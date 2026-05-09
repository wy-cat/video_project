
// ==============================
// 步骤输出管理
// ==============================
let currentTaskId = null; // 当前任务ID
let stepOutputs = {}; // 存储每个步骤的输出内容（HTML格式）
let stepRawData = {}; // 存储每个步骤的原始数据（用于编辑）
let currentSelectedStep = null;
let isEditing = false; // 当前是否处于编辑状态
let currentEditingItem = null;

let storyResult;
let shotScript;
let keyframePromptList;
let keyframeImageList;
let videoPromptList;
let videoUrls;
let mosaicedVideo;
let finalVideo;

const STEP_LABELS = {
    1: '生成故事',
    2: '分镜脚本',
    3: '关键帧提示词',
    4: '生成图片',
    5: '视频提示词',
    6: '生成视频',
    7: '拼接视频',
    8: '添加BGM'
};

// ==============================
// 获取当前任务ID
// 优先使用全局 currentTaskId，其次使用待确认任务ID，最后从任务列表取最新任务
// ==============================
async function getCurrentTaskId() {
    // 1. 如果你在开始生成时已经保存过当前任务ID，优先使用它
    if (window.currentTaskId) {
        return window.currentTaskId;
    }

    // 2. 如果当前处于“等待确认步骤”的状态，优先使用等待确认里的 taskId
    if (window.pendingConfirmation && window.pendingConfirmation.taskId) {
        window.currentTaskId = window.pendingConfirmation.taskId;
        return window.currentTaskId;
    }

    // 3. 兜底：从任务列表中取最新任务
    const tasksResponse = await fetch('http://localhost:3001/api/video/tasks');
    const tasksData = await tasksResponse.json();

    if (!tasksData.success || !Array.isArray(tasksData.tasks) || tasksData.tasks.length === 0) {
        throw new Error('没有找到当前任务');
    }

    // 你的 getAllTasks 返回的是任务数组，但不一定保证排序，所以这里按 updatedAt 倒序取最新
    const sortedTasks = tasksData.tasks.sort((a, b) => {
        return new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt);
    });

    window.currentTaskId = sortedTasks[0].taskId;
    return window.currentTaskId;
}

// 更新步骤卡片显示（根据stepOutputs数据动态生成卡片）
function updateStepCards() {
    const cardsContainer = document.getElementById('stepOutputCards');
    cardsContainer.innerHTML = '';

    Object.keys(stepOutputs).sort((a, b) => a - b).forEach(step => {
        const card = document.createElement('div');
        card.className = 'step-card';
        card.dataset.step = step;

        if (step == currentSelectedStep) {
            card.classList.add('active');
        }

        card.innerHTML = `
            <div class="step-card-number">步骤 ${step}</div>
            <div class="step-card-label">${STEP_LABELS[step] || '处理中'}</div>
        `;

        card.addEventListener('click', () => selectStepCard(step));
        cardsContainer.appendChild(card);
    });
}
// ==============================
// 获取首帧和尾帧
// 功能：从图片URL数组中提取相邻的首尾帧对
// 输入：imageUrls（图片URL数组）
// 输出：{ firstFrames, lastFrames }（首尾帧数组对）
// 说明：用于视频生成的首尾帧参考
// 例如：[img1, img2, img3] -> firstFrames=[img1, img2], lastFrames=[img2, img3]
// ==============================
function getFirstLastFrames(imageUrls) {
    try {
        console.log('\n🎞️ [getFirstLastFrames] 提取首尾帧');

        if (!imageUrls || imageUrls.length < 2) {
            throw new Error('图片URL数组长度必须至少为2');
        }

        console.log('📊 图片总数:', imageUrls.length);
        console.log('');

        const firstFrames = [];
        const lastFrames = [];

        // 遍历生成相邻成对帧
        for (let i = 0; i < imageUrls.length - 1; i++) {
            if (!imageUrls[i] || !imageUrls[i + 1]) {
                console.warn(`  ⚠️ 帧对 ${i + 1} 包含空URL，跳过`);
                continue;
            }

            firstFrames.push(imageUrls[i]);
            lastFrames.push(imageUrls[i + 1]);
        }

        if (firstFrames.length === 0) {
            throw new Error('没有有效的帧对');
        }

        console.log('');
        console.log('✅ 首尾帧提取完成');
        console.log('📊 首帧数量:', firstFrames.length);
        console.log('📊 尾帧数量:', lastFrames.length);
        console.log('');

        return { firstFrames, lastFrames };
    } catch (error) {
        console.error('❌ 提取首尾帧失败:', error.message);
        throw error;
    }
};

// ==========================================
// 辅助工具函数-start
// ==========================================

function escapeHtmlForDisplay(text) {
    if (text === null || text === undefined) return '';
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function escapeJsString(text) {
    if (text === null || text === undefined) return '';
    return String(text)
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/"/g, '&quot;')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '');
}

function formatRuleList(list) {
    if (!Array.isArray(list) || list.length === 0) {
        return '<p class="empty-text">暂无</p>';
    }

    let html = '<ul class="rule-list">';
    list.forEach(item => {
        html += `<li>${escapeHtmlForDisplay(item)}</li>`;
    });
    html += '</ul>';

    return html;
}

function formatInfoItem(label, value) {
    return `
        <div class="scene-item">
            <div class="scene-label">${escapeHtmlForDisplay(label)}</div>
            <div class="scene-text">${escapeHtmlForDisplay(value || '暂无')}</div>
        </div>
    `;
}

function formatRoleLine(label, value) {
    if (!value) return '';

    return `
        <div class="role-line">
            <span class="role-line-label">${escapeHtmlForDisplay(label)}：</span>
            <span class="role-line-text">${escapeHtmlForDisplay(value)}</span>
        </div>
    `;
}

function formatShotField(label, value) {
    return `
        <div class="shot-field">
            <div class="shot-field-label">${escapeHtmlForDisplay(label)}</div>
            <div class="shot-field-text">${escapeHtmlForDisplay(value || '暂无')}</div>
        </div>
    `;
}

function formatStoryParagraphs(text) {
    if (!text) return '<p>无故事内容</p>';

    const safeText = escapeHtmlForDisplay(text);

    // 按较明显的句号、问号、感叹号后面进行轻量分段
    const sentences = safeText
        .split(/(?<=[。！？])/)
        .map(item => item.trim())
        .filter(Boolean);

    if (sentences.length <= 3) {
        return `<p>${safeText}</p>`;
    }

    const paragraphs = [];
    let current = '';

    sentences.forEach((sentence, index) => {
        current += sentence;

        // 每 3 句左右分一段
        if ((index + 1) % 3 === 0) {
            paragraphs.push(current);
            current = '';
        }
    });

    if (current) {
        paragraphs.push(current);
    }

    return paragraphs.map(p => `<p>${p}</p>`).join('');
}
// ==========================================
// 辅助工具函数-end
// ==========================================



// 选择步骤卡片并显示对应内容
function selectStepCard(step) {
    currentSelectedStep = step;
    isEditing = false; // 切换步骤时退出编辑状态
    console.log(`📌 选择步骤 ${step} - ${STEP_LABELS[step] || '未知步骤'}`);
    // 更新卡片高亮
    document.querySelectorAll('.step-card').forEach(card => {
        card.classList.remove('active');
        if (card.dataset.step == step) {
            card.classList.add('active');
        }
    });

    // 显示对应内容
    renderStepContent(step);
}

// 渲染步骤内容（包含加载状态 + 已完成内容）
function renderStepContent(step) {
    const contentContainer = document.getElementById('stepOutputContent');
    const stepNum = Number(step);

    const content = stepOutputs[stepNum];
    const rawData = stepRawData[stepNum];
    const stepName = STEP_LABELS[stepNum] || `步骤${stepNum}`;

    // ==========================================
    // 🔥 唯一正确：只有 content === null → 正在生成
    // ==========================================
    if (content === null) {
        contentContainer.innerHTML = `
            <p style="color:#007bff; font-weight:600;">
                ⏳ 正在生成【${stepName}】...
            </p>
        `;
        return;
    }

    // ==========================================
    // 有内容 → 正常渲染
    // ==========================================
    if (content) {
        const isEditable = [1, 2, 3, 5].includes(Number(step));
        const isRegeneratable = [1, 2, 3, 5].includes(Number(step));

        let html = '';
        html += '<div class="step-output-header">';
        html += `<div class="step-output-title">${STEP_LABELS[stepNum]}</div>`;

        if ((isEditable || isRegeneratable) && rawData) {
            html += '<div class="step-output-actions">';

            if (!isEditing) {
                if (isRegeneratable)
                    html += `<button class="regenerate-btn" onclick="regenerateStep(${stepNum})">🔄 全部重新生成</button>`;
                if (isEditable)
                    html += `<button class="edit-btn" onclick="enterEditMode(${stepNum})">✏️ 编辑</button>`;
            } else {
                html += `<button class="save-btn" onclick="saveEdit(${stepNum})">💾 保存</button>`;
                html += `<button class="cancel-btn" onclick="cancelEdit(${stepNum})">❌ 取消</button>`;
            }
            html += '</div>';
        }
        html += '</div>';

        html += '<div class="step-output-body">';

        if (isEditing) {
            const editableText = getEditableText(stepNum, rawData);
            html += `<textarea id="editTextarea" rows="15">${escapeHtmlForTextarea(editableText)}</textarea>`;
        } else {
            // html += `<pre>${content}</pre>`;
            html += `<div class="step-output-render">${content}</div>`;
        }
        html += '</div>';

        contentContainer.innerHTML = html;
        return;
    }

    // ==========================================
    // 完全无内容
    // ==========================================
    contentContainer.innerHTML = '<p style="color: #999; text-align: center;">暂无输出内容</p>';
}

// 添加步骤输出并更新显示
function addStepOutput(step, message, result = null, autoSelect = true) {

    const stepNum = Number(step);

    if (result) {
        // 根据步骤和结果数据格式化显示内容
        stepOutputs[stepNum] = formatStepResult(stepNum, result);

        // 保存原始数据，后续编辑、重新生成、弹窗都用这个
        stepRawData[stepNum] = result;
    }
    // 新增步骤卡片
    updateStepCards();

    // 自动选中最新步骤（可选），或者当前没有选中任何步骤时也要选中
    if (autoSelect || currentSelectedStep === null) {
        selectStepCard(stepNum);
    }
}

// 根据步骤和结果数据格式化显示内容
function formatStepResult(step, result) {
    const stepNum = Number(step);

    if (!result) {
        return '<p style="color:#999; text-align:center;">暂无输出内容</p>';
    }

    switch (stepNum) {
        case 1: // 生成故事
            return formatStoryResult(result);
        case 2: // 分镜脚本
            return formatShotScriptResult(result);
        case 3: // 关键帧提示词
            return formatImagePromptsResult(result);
        case 4: // 生成图片
            return formatImagesResult(result);
        case 5: // 视频提示词
            return formatVideoPromptsResult(result);
        case 6: // 生成视频
            return formatVideosResult(result);
        case 7: // 拼接视频
            return formatVideoEditingResult(result); // 目前没有具体数据结构，先简单展示
        default:
            return `<pre>${escapeHtml(JSON.stringify(result, null, 2))}</pre>`;
    }
}

// 步骤1：故事展示（优化版）
function formatStoryResult(result) {
    const storyResult = result.storyResult || result;

    if (!storyResult) {
        return '<p class="empty-text">无故事内容</p>';
    }

    const story = storyResult.story || '无故事内容';
    const storyCore = storyResult.story_core || '';
    const emotionArc = storyResult.main_emotion_arc || '';
    const motifs = Array.isArray(storyResult.key_visual_motifs)
        ? storyResult.key_visual_motifs
        : [];
    const rhythm = storyResult.suggested_video_rhythm || '';

    let html = `
        <div class="story-result-container">
            <div class="story-hero-card output-item-box" data-step="1">
                <div class="story-hero-header">
                    <div>
                        <div class="story-title">📖 故事生成结果</div>
                        <div class="story-subtitle">用于后续分镜、关键帧、视频提示词生成的核心叙事基础</div>
                    </div>

                    <div class="story-badge">STEP 1</div>
                </div>

                ${
                    storyCore
                        ? `
                            <div class="story-core-card">
                                <div class="story-core-label">故事核心</div>
                                <div class="story-core-text">${escapeHtmlForDisplay(storyCore)}</div>
                            </div>
                        `
                        : ''
                }
            </div>
    `;

    html += `
        <div class="story-main-grid">
            <div class="story-content-card">
                <div class="story-section-title">
                    <span>完整故事</span>
                </div>
                <div class="story-full-text">
                    ${formatStoryParagraphs(story)}
                </div>
            </div>

            <div class="story-side-panel">
    `;

    if (emotionArc) {
        html += `
            <div class="story-mini-card">
                <div class="story-mini-title">情绪弧线</div>
                <div class="story-mini-text">${escapeHtmlForDisplay(emotionArc)}</div>
            </div>
        `;
    }

    if (motifs.length > 0) {
        html += `
            <div class="story-mini-card">
                <div class="story-mini-title">关键视觉母题</div>
                <div class="motif-list">
                    ${motifs.map((item, index) => `
                        <div class="motif-item">
                            <span class="motif-index">${index + 1}</span>
                            <span>${escapeHtmlForDisplay(item)}</span>
                        </div>
                    `).join('')}
                </div>
            </div>
        `;
    }

    if (rhythm) {
        html += `
            <div class="story-mini-card">
                <div class="story-mini-title">建议视频节奏</div>
                <div class="story-mini-text">${escapeHtmlForDisplay(rhythm)}</div>
            </div>
        `;
    }

    html += `
            </div>
        </div>
    `;

    html += '</div>';

    return html;
}

// 步骤2：分镜脚本展示（优化版）
function formatShotScriptResult(result) {
    const shotScript = result.shotScript || result;
    if (!shotScript) return '无分镜脚本数据';

    const {
        visual_bible = {},
        scene_detail = {},
        roles = [],
        shot_lists = []
    } = shotScript;

    let html = '<div class="shot-script-container">';

    // ==============================
    // 1. 顶部概览
    // ==============================
    html += `
        <div class="shot-section shot-overview">
            <div class="shot-section-title">
                <span class="section-icon">🎬</span>
                <span>分镜脚本总览</span>
            </div>

            <div class="overview-card">
                <div class="overview-main">
                    <div class="overview-label">故事核心</div>
                    <div class="overview-text">${escapeHtmlForDisplay(visual_bible.story_core || '暂无')}</div>
                </div>

                <div class="overview-grid">
                    <div class="overview-item">
                        <div class="overview-item-label">视觉风格</div>
                        <div class="overview-item-text">${escapeHtmlForDisplay(visual_bible.visual_style || '暂无')}</div>
                    </div>

                    <div class="overview-item">
                        <div class="overview-item-label">色彩基调</div>
                        <div class="overview-item-text">${escapeHtmlForDisplay(visual_bible.color_palette || '暂无')}</div>
                    </div>

                    <div class="overview-item">
                        <div class="overview-item-label">光影规则</div>
                        <div class="overview-item-text">${escapeHtmlForDisplay(visual_bible.lighting_rule || '暂无')}</div>
                    </div>

                    <div class="overview-item">
                        <div class="overview-item-label">镜头规则</div>
                        <div class="overview-item-text">${escapeHtmlForDisplay(visual_bible.camera_rule || '暂无')}</div>
                    </div>

                    <div class="overview-item">
                        <div class="overview-item-label">运动规则</div>
                        <div class="overview-item-text">${escapeHtmlForDisplay(visual_bible.motion_rule || '暂无')}</div>
                    </div>
                </div>
            </div>
        </div>
    `;

    // ==============================
    // 2. 连续性规则 / 禁止项
    // ==============================
    html += `
        <div class="shot-section rules-section">
            <div class="rule-box">
                <div class="rule-title">✅ 连续性规则</div>
                ${formatRuleList(visual_bible.continuity_rules)}
            </div>

            <div class="rule-box negative-rule-box">
                <div class="rule-title">🚫 禁止项</div>
                ${formatRuleList(visual_bible.negative_rules)}
            </div>
        </div>
    `;

    // ==============================
    // 3. 场景设定
    // ==============================
    html += `
        <div class="shot-section">
            <div class="shot-section-title">
                <span class="section-icon">🏞️</span>
                <span>场景设定</span>
            </div>

            <div class="scene-grid">
                ${formatInfoItem('地点', scene_detail.location)}
                ${formatInfoItem('空间布局', scene_detail.layout)}
                ${formatInfoItem('时间', scene_detail.time)}
                ${formatInfoItem('天气', scene_detail.weather)}
                ${formatInfoItem('色调', scene_detail.tone)}
                ${formatInfoItem('光照', scene_detail.lighting)}
                ${formatInfoItem('氛围', scene_detail.atmosphere)}
                ${formatInfoItem('声音', scene_detail.sound)}
            </div>

            ${
                scene_detail.consistency_prompt
                    ? `<div class="consistency-prompt">
                        <div class="mini-title">场景一致性提示词</div>
                        <div class="prompt-content">${escapeHtmlForDisplay(scene_detail.consistency_prompt)}</div>
                    </div>`
                    : ''
            }
        </div>
    `;

    // ==============================
    // 4. 角色设定
    // ==============================
    html += `
        <div class="shot-section">
            <div class="shot-section-title">
                <span class="section-icon">👥</span>
                <span>角色设定</span>
            </div>
    `;

    if (Array.isArray(roles) && roles.length > 0) {
        html += '<div class="role-grid">';

        roles.forEach(role => {
            html += `
                <div class="role-card">
                    <div class="role-header">
                        <div>
                            <div class="role-name">${escapeHtmlForDisplay(role.name || '未命名角色')}</div>
                            <div class="role-meta">
                                ${escapeHtmlForDisplay(role.gender || '')}
                                ${role.age ? `｜${escapeHtmlForDisplay(role.age)}` : ''}
                                ${role.identity ? `｜${escapeHtmlForDisplay(role.identity)}` : ''}
                            </div>
                        </div>
                        <div class="role-id">${escapeHtmlForDisplay(role.id || '')}</div>
                    </div>

                    ${formatRoleLine('外貌', role.appearance)}
                    ${formatRoleLine('服装', role.costume)}
                    ${formatRoleLine('道具', role.props)}
                    ${formatRoleLine('气质', role.temperament)}

                    ${
                        role.consistency_prompt
                            ? `<div class="role-prompt">
                                <div class="mini-title">角色一致性提示词</div>
                                <div class="prompt-content">${escapeHtmlForDisplay(role.consistency_prompt)}</div>
                            </div>`
                            : ''
                    }
                </div>
            `;
        });

        html += '</div>';
    } else {
        html += '<p class="empty-text">无角色信息</p>';
    }

    html += '</div>';

    // ==============================
    // 5. 分镜列表
    // ==============================
    html += `
        <div class="shot-section">
            <div class="shot-section-title">
                <span class="section-icon">📋</span>
                <span>分镜列表</span>
                <span class="shot-count">${Array.isArray(shot_lists) ? shot_lists.length : 0} 个镜头</span>
            </div>
    `;

    if (Array.isArray(shot_lists) && shot_lists.length > 0) {
        html += '<div class="shot-list">';

        shot_lists.forEach((shot, idx) => {
            const shotId = shot.shot_id || idx + 1;

            html += `
                <div class="shot-card output-item-box" data-step="2" data-index="${idx}">
                    <div class="shot-card-header">
                        <div>
                            <div class="shot-title">镜头 ${shotId}</div>
                            <div class="shot-subtitle">
                                ${escapeHtmlForDisplay(shot.camera_size || '未设置景别')}
                                ${shot.camera_angle ? `｜${escapeHtmlForDisplay(shot.camera_angle)}` : ''}
                                ${shot.duration ? `｜${escapeHtmlForDisplay(shot.duration)} 秒` : ''}
                            </div>
                        </div>

                        <div class="shot-actions">
                            <button class="regenerate-btn" onclick="regenerateSingleOutput(2, ${idx})">🔄 重新生成</button>
                            <button class="edit-btn" onclick="enterSingleEdit(2, ${idx})">✏️ 编辑</button>
                        </div>
                    </div>

                    <div class="shot-highlight">
                        <div class="highlight-label">剧情功能</div>
                        <div class="highlight-text">${escapeHtmlForDisplay(shot.narrative_function || '暂无')}</div>
                    </div>

                    <div class="shot-detail-grid">
                        ${formatShotField('画面动作', shot.screen_action)}
                        ${formatShotField('起始状态', shot.start_state)}
                        ${formatShotField('结束状态', shot.end_state)}
                        ${formatShotField('情绪', shot.emotion)}
                        ${formatShotField('构图', shot.composition)}
                        ${formatShotField('环境', shot.environment)}
                        ${formatShotField('光照', shot.lighting)}
                        ${formatShotField('视觉焦点', shot.visual_focus)}
                        ${formatShotField('台词/旁白', shot.dialogue_or_voiceover)}
                        ${formatShotField('转场', shot.transition)}
                    </div>

                    <div class="motion-box">
                        <div class="motion-item">
                            <div class="mini-title">视频动作提示</div>
                            <div class="prompt-content">${escapeHtmlForDisplay(shot.video_motion_hint || '暂无')}</div>
                        </div>

                        <div class="motion-item">
                            <div class="mini-title">镜头运动提示</div>
                            <div class="prompt-content">${escapeHtmlForDisplay(shot.camera_motion_hint || '暂无')}</div>
                        </div>
                    </div>

                    <details class="continuity-details">
                        <summary>查看镜头衔接信息</summary>
                        <div class="continuity-content">
                            ${formatShotField('承接上一镜头', shot.continuity_from_previous)}
                            ${formatShotField('衔接下一镜头', shot.continuity_to_next)}
                        </div>
                    </details>
                </div>
            `;
        });

        html += '</div>';
    } else {
        html += '<p class="empty-text">无分镜列表</p>';
    }

    html += '</div>';
    html += '</div>';

    return html;
}

// 步骤3：关键帧提示词展示（优化版：首尾帧并排）
function formatImagePromptsResult(result) {
    console.log('🔍 格式化关键帧提示词结果:', result);

    if (!result || !Array.isArray(result.keyframePromptList)) {
        return '<p class="empty-text">无关键帧提示词数据</p>';
    }

    const list = result.keyframePromptList;

    let html = `
        <div class="keyframe-prompts-container">
            <div class="keyframe-section-header">
                <div>
                    <div class="keyframe-section-title">🖼️ 关键帧提示词</div>
                    <div class="keyframe-section-subtitle">
                        每个分镜包含起始帧和结束帧，用于后续首尾帧图片生成
                    </div>
                </div>
                <div class="keyframe-count">${list.length} 组关键帧</div>
            </div>

            <div class="keyframe-list">
    `;

    list.forEach((item, idx) => {
        const shotId = item.shot_id || idx + 1;
        const startFramePrompt = item.startFramePrompt || '';
        const endFramePrompt = item.endFramePrompt || '';

        html += `
            <div class="keyframe-card output-item-box" data-step="3" data-index="${idx}">
                <div class="keyframe-card-header">
                    <div>
                        <div class="keyframe-title">分镜 ${shotId}</div>
                        <div class="keyframe-subtitle">首尾帧提示词</div>
                    </div>

                    <div class="item-actions">
                        <button class="regenerate-btn" onclick="regenerateSingleOutput(3, ${idx})">🔄 重新生成</button>
                        <button class="edit-btn" onclick="enterSingleEdit(3, ${idx})">✏️ 编辑</button>
                    </div>
                </div>

                <div class="keyframe-pair">
                    <div class="frame-prompt-card start-frame-card">
                        <div class="frame-prompt-title">
                            <span class="frame-tag">START</span>
                            <strong>起始帧</strong>
                        </div>
                        <div class="frame-prompt-text" id="singleText_3_${idx}_start">
                            ${escapeHtmlForDisplay(startFramePrompt)}
                        </div>
                    </div>

                    <div class="frame-prompt-card end-frame-card">
                        <div class="frame-prompt-title">
                            <span class="frame-tag">END</span>
                            <strong>结束帧</strong>
                        </div>
                        <div class="frame-prompt-text" id="singleText_3_${idx}_end">
                            ${escapeHtmlForDisplay(endFramePrompt)}
                        </div>
                    </div>
                </div>
            </div>
        `;
    });

    html += `
            </div>
        </div>
    `;

    return html;
}

// 步骤4：图片展示（每行两个，可点击查看提示词）
function formatImagesResult(result) {
    const keyframeImageList = result.keyframeImageList;
    const keyframePromptList = result.keyframePromptList || stepRawData[3]?.keyframePromptList || [];

    if (!Array.isArray(keyframeImageList)) {
        return '无图片数据';
    }

    let html = '<div class="media-grid">';

    keyframeImageList.forEach((item, idx) => {
        const promptItem = keyframePromptList[idx] || {};
        const shotId = item.shot_id || idx + 1;

        html += `
            <div class="media-item output-item-box" data-step="4" data-index="${idx}">
                <div class="item-box-header">
                    <div class="prompt-number">镜头 ${shotId} 首帧</div>
                    <div class="item-actions">
                        <button class="regenerate-btn" onclick="regenerateSingleFrameImage(${idx}, 'start')">🔄 重生首帧</button>
                    </div>
                </div>
                <img src="${item.startImageUrl}" alt="镜头${shotId}首帧">
                <div class="media-caption" onclick="showImagePrompt(${idx}, '${escapeHtml(promptItem.startFramePrompt || '')}')">查看首帧提示词</div>
            </div>

            <div class="media-item output-item-box" data-step="4" data-index="${idx}">
                <div class="item-box-header">
                    <div class="prompt-number">镜头 ${shotId} 尾帧</div>
                    <div class="item-actions">
                        <button class="regenerate-btn" onclick="regenerateSingleFrameImage(${idx}, 'end')">🔄 重生尾帧</button>
                    </div>
                </div>
                <img src="${item.endImageUrl}" alt="镜头${shotId}尾帧">
                <div class="media-caption" onclick="showImagePrompt(${idx}, '${escapeHtml(promptItem.endFramePrompt || '')}')">查看尾帧提示词</div>
            </div>
        `;
    });

    html += '</div>';
    return html;
}

async function regenerateSingleFrameImage(index, frameType) {
    if (!confirm(`确定要重新生成镜头 ${index + 1} 的${frameType === 'start' ? '首帧' : '尾帧'}图片吗？`)) {
        return;
    }

    try {
        const taskId = await getCurrentTaskId();

        const response = await fetch(`http://localhost:3001/api/video/task/${taskId}/single-regenerate-frame-image`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ index, frameType })
        });

        const result = await response.json();
        if (!result.success) throw new Error(result.error || '单帧图片重新生成失败');

        const rawData = stepRawData[4];
        if (!rawData || !Array.isArray(rawData.keyframeImageList)) {
            throw new Error('前端找不到关键帧图片数据');
        }

        if (frameType === 'start') {
            rawData.keyframeImageList[index].startImageUrl = result.data.imageUrl;
        } else {
            rawData.keyframeImageList[index].endImageUrl = result.data.imageUrl;
        }

        stepRawData[4] = rawData;
        stepOutputs[4] = formatStepResult(4, rawData);

        renderStepContent(4);
        alert('✅ 单帧图片重新生成完成');
    } catch (error) {
        console.error(error);
        alert('重新生成失败：' + error.message);
    }
}

// 步骤5：视频提示词展示（每个一个框）
function formatVideoPromptsResult(result) {
    const list = result.videoPromptList;

    if (!Array.isArray(list)) {
        return '无视频提示词数据';
    }

    let html = '<div class="prompts-grid">';

    list.forEach((item, idx) => {
        const shotId = typeof item === 'string' ? idx + 1 : item.shot_id || idx + 1;
        const prompt = typeof item === 'string' ? item : item.videoPrompt;

        html += `
            <div class="prompt-box output-item-box" data-step="5" data-index="${idx}">
                <div class="item-box-header">
                    <div class="prompt-number">镜头 ${shotId} 视频提示词</div>
                    <div class="item-actions">
                        <button class="regenerate-btn" onclick="regenerateSingleOutput(5, ${idx})">🔄 重新生成</button>
                        <button class="edit-btn" onclick="enterSingleEdit(5, ${idx})">✏️ 编辑</button>
                    </div>
                </div>
                <div class="prompt-text" id="singleText_5_${idx}">${escapeHtmlForDisplay(prompt || '')}</div>
            </div>
        `;
    });

    html += '</div>';
    return html;
}

// 步骤6：视频展示（每行两个，可点击查看提示词和参考图）
function formatVideosResult(result) {
    const videoUrls = result.videoUrls;
    const videoPromptList = result.videoPromptList || [];
    const keyframeImageList = result.keyframeImageList || [];

    if (!Array.isArray(videoUrls)) {
        return '无视频数据';
    }

    let html = '<div class="media-grid">';

    videoUrls.forEach((item, idx) => {
        if (!item) return;

        const videoUrl = typeof item === 'string' ? item : item.videoUrl;
        const shotId = typeof item === 'string' ? idx + 1 : item.shot_id || idx + 1;

        const promptItem = videoPromptList[idx];
        const prompt = typeof promptItem === 'string'
            ? promptItem
            : promptItem?.videoPrompt || '';

        const imageItem = keyframeImageList[idx] || {};
        const firstFrame = imageItem.startImageUrl || '';
        const lastFrame = imageItem.endImageUrl || '';

        html += `
            <div class="media-item output-item-box" data-step="6" data-index="${idx}">
                <div class="item-box-header">
                    <div class="prompt-number">镜头 ${shotId} 视频</div>
                    <div class="item-actions">
                        <button class="regenerate-btn" onclick="regenerateSingleOutput(6, ${idx})">🔄 重新生成</button>
                    </div>
                </div>
                <video src="${videoUrl}" controls></video>
                <div class="media-caption" onclick="showVideoInfo(${idx}, '${escapeHtml(prompt)}', '${firstFrame}', '${lastFrame}')">
                    查看视频提示词与参考图
                </div>
            </div>
        `;
    });

    html += '</div>';
    return html;
}

// 步骤7：视频结果展示（目前没有具体数据结构，先简单展示）
function formatVideoEditingResult(result) { }


// HTML转义函数
function escapeHtml(value) {
    if (value === null || value === undefined) return '';

    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// 显示关键帧提示词模态框（带编辑和重新生成功能）
function showImagePrompt(index, prompt) {
    const unescapedPrompt = prompt.replace(/\\'/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.innerHTML = `
        <div class="modal-content">
            <div class="modal-header">
                <h3>图片 ${index + 1} - 提示词</h3>
                <div class="modal-header-actions">
                    <button class="regenerate-btn" onclick="regenerateSingleImage(${index})">🔄 重新生成</button>
                    <button class="edit-btn" onclick="editImagePrompt(${index}, '${escapeHtml(unescapedPrompt)}')">✏️ 编辑</button>
                    <button class="modal-close" onclick="this.parentElement.parentElement.parentElement.parentElement.remove()">×</button>
                </div>
            </div>
            <div class="modal-body">
                <p id="imagePromptText_${index}">${unescapedPrompt}</p>
            </div>
        </div>
    `;

    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            modal.remove();
        }
    });

    document.body.appendChild(modal);
}

// 编辑关键帧提示词
function editImagePrompt(index, prompt) {
    const unescapedPrompt = prompt.replace(/\\'/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    const textElement = document.getElementById(`imagePromptText_${index}`);

    if (!textElement) return;

    // 替换为可编辑的textarea
    textElement.outerHTML = `
        <div>
            <textarea id="imagePromptEdit_${index}" rows="8" style="width: 100%; padding: 8px; border: 1px solid #ddd; border-radius: 4px;">${unescapedPrompt}</textarea>
            <div style="margin-top: 10px; display: flex; gap: 8px;">
                <button class="save-btn" onclick="saveImagePromptEdit(${index})">💾 保存</button>
                <button class="cancel-btn" onclick="cancelImagePromptEdit(${index}, '${escapeHtml(unescapedPrompt)}')">❌ 取消</button>
            </div>
        </div>
    `;
}

// 保存关键帧提示词编辑
async function saveImagePromptEdit(index) {
    const textarea = document.getElementById(`imagePromptEdit_${index}`);
    if (!textarea) return;

    const newPrompt = textarea.value.trim();
    if (!newPrompt) {
        alert('提示词不能为空');
        return;
    }

    try {
        // 获取当前步骤3的数据
        const rawData = stepRawData[3];
        if (!rawData || !rawData.imagePromptList) {
            throw new Error('找不到关键帧提示词数据');
        }

        // 更新提示词
        rawData.imagePromptList[index] = newPrompt;

        // 更新缓存
        await updateStepCache(3, rawData);

        // 更新显示
        stepOutputs[3] = formatStepResult(3, rawData);
        if (currentSelectedStep == 3) {
            renderStepContent(3);
        }

        // 关闭弹窗
        document.querySelector('.modal-overlay').remove();

        alert('✅ 提示词已更新！');
    } catch (error) {
        console.error('保存失败:', error);
        alert('保存失败: ' + error.message);
    }
}

// 取消关键帧提示词编辑
function cancelImagePromptEdit(index, originalPrompt) {
    const unescapedPrompt = originalPrompt.replace(/\\'/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    const editContainer = document.getElementById(`imagePromptEdit_${index}`).parentElement;
    editContainer.outerHTML = `<p id="imagePromptText_${index}">${unescapedPrompt}</p>`;
}

// 重新生成单个图片
async function regenerateSingleImage(index) {
    alert('单个图片重新生成功能开发中，当前请使用步骤级别的重新生成');
}

// 显示视频信息模态框（提示词+参考图+编辑+重新生成）
function showVideoInfo(index, prompt, firstFrame, lastFrame) {
    const unescapedPrompt = prompt.replace(/\\'/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.innerHTML = `
        <div class="modal-content modal-large">
            <div class="modal-header">
                <h3>视频 ${index + 1} - 详细信息</h3>
                <div class="modal-header-actions">
                    <button class="regenerate-btn" onclick="regenerateSingleVideo(${index})">🔄 单个重新生成</button>
                    <button class="edit-btn" onclick="editVideoPrompt(${index}, '${escapeHtml(unescapedPrompt)}')">✏️ 编辑</button>
                    <button class="modal-close" onclick="this.parentElement.parentElement.parentElement.parentElement.remove()">×</button>
                </div>
            </div>
            <div class="modal-body">
                <div class="modal-section">
                    <h4>视频提示词</h4>
                    <p id="videoPromptText_${index}">${unescapedPrompt}</p>
                </div>
                <div class="modal-section">
                    <h4>参考图</h4>
                    <div class="reference-images">
                        <div class="reference-image-item">
                            <img src="${firstFrame}" alt="首帧">
                            <p>首帧</p>
                        </div>
                        <div class="reference-image-item">
                            <img src="${lastFrame}" alt="尾帧">
                            <p>尾帧</p>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;

    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            modal.remove();
        }
    });

    document.body.appendChild(modal);
}

// 编辑视频提示词
function editVideoPrompt(index, prompt) {
    const unescapedPrompt = prompt.replace(/\\'/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    const textElement = document.getElementById(`videoPromptText_${index}`);

    if (!textElement) return;

    // 替换为可编辑的textarea
    textElement.outerHTML = `
        <div>
            <textarea id="videoPromptEdit_${index}" rows="8" style="width: 100%; padding: 8px; border: 1px solid #ddd; border-radius: 4px;">${unescapedPrompt}</textarea>
            <div style="margin-top: 10px; display: flex; gap: 8px;">
                <button class="save-btn" onclick="saveVideoPromptEdit(${index})">💾 保存</button>
                <button class="cancel-btn" onclick="cancelVideoPromptEdit(${index}, '${escapeHtml(unescapedPrompt)}')">❌ 取消</button>
            </div>
        </div>
    `;
}

// 保存视频提示词编辑
async function saveVideoPromptEdit(index) {
    const textarea = document.getElementById(`videoPromptEdit_${index}`);
    if (!textarea) return;

    const newPrompt = textarea.value.trim();
    if (!newPrompt) {
        alert('提示词不能为空');
        return;
    }

    try {
        // 获取当前步骤6的数据
        const rawData = stepRawData[6];
        if (!rawData || !rawData.videoPromptList) {
            throw new Error('找不到视频提示词数据');
        }

        // 更新提示词
        rawData.videoPromptList[index] = newPrompt;

        // 更新缓存
        await updateStepCache(6, rawData);

        // 更新显示
        stepOutputs[6] = formatStepResult(6, rawData);
        if (currentSelectedStep == 6) {
            renderStepContent(6);
        }

        // 关闭弹窗
        document.querySelector('.modal-overlay').remove();

        alert('✅ 提示词已更新！');
    } catch (error) {
        console.error('保存失败:', error);
        alert('保存失败: ' + error.message);
    }
}

// 取消视频提示词编辑
function cancelVideoPromptEdit(index, originalPrompt) {
    const unescapedPrompt = originalPrompt.replace(/\\'/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    const editContainer = document.getElementById(`videoPromptEdit_${index}`).parentElement;
    editContainer.outerHTML = `<p id="videoPromptText_${index}">${unescapedPrompt}</p>`;
}

// 重新生成单个视频
async function regenerateSingleVideo(index) {
    alert('单个视频重新生成功能开发中，当前请使用步骤级别的重新生成');
}



// 获取可编辑的文本内容
function getEditableText(step, rawData) {
    const stepNum = Number(step);

    switch (stepNum) {
        case 1:
            return JSON.stringify(rawData.storyResult || rawData, null, 2);

        case 2:
            return JSON.stringify(rawData.shotScript || rawData, null, 2);

        case 3:
            return JSON.stringify(rawData.keyframePromptList || [], null, 2);

        case 5:
            return JSON.stringify(rawData.videoPromptList || [], null, 2);

        default:
            return JSON.stringify(rawData, null, 2);
    }
}

// 转义HTML用于textarea
function escapeHtmlForTextarea(text) {
    if (!text) return '';
    return text.replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// 进入编辑模式
function enterEditMode(step) {
    isEditing = true;
    renderStepContent(step);
}

// 取消编辑
function cancelEdit(step) {
    isEditing = false;
    renderStepContent(step);
}

// 保存编辑
async function saveEdit(step) {
    const textarea = document.getElementById('editTextarea');
    if (!textarea) return;

    const newContent = textarea.value;
    const stepNum = Number(step);

    try {
        // 解析编辑后的内容
        let updatedData = null;

        switch (stepNum) {
            case 1: // 故事
                updatedData = {
                    storyResult: JSON.parse(newContent)
                };
                break;
            case 2: // 分镜脚本
                try {
                    updatedData = {
                        shotScript: JSON.parse(newContent)
                    };
                } catch (e) {
                    alert('分镜脚本格式错误，请确保是有效的JSON格式');
                    return;
                }
                break;
            case 3: // 关键帧提示词
                updatedData = {
                    keyframePromptList: JSON.parse(newContent)
                };
                break;
            case 5: // 视频提示词
                updatedData = {
                    videoPromptList: JSON.parse(newContent)
                };
                break;
            default:
                alert('该步骤不支持编辑');
                return;
        }

        // 更新本地数据
        stepRawData[step] = updatedData;
        stepOutputs[step] = formatStepResult(step, updatedData);

        // 调用后端API更新缓存
        await updateStepCache(step, updatedData);

        // 退出编辑模式
        isEditing = false;
        renderStepContent(step);

        alert('✅ 保存成功！内容已更新到缓存');
    } catch (error) {
        console.error('保存失败:', error);
        alert('保存失败: ' + error.message);
    }
}

// 进入单项编辑（步骤3和步骤5的提示词列表项）
function enterSingleEdit(step, index) {
    const stepNum = Number(step);
    const rawData = stepRawData[stepNum];

    if (!rawData) {
        alert('找不到当前步骤数据');
        return;
    }

    let value = '';

    if (stepNum === 3) {
        const item = rawData.keyframePromptList?.[index];
        if (!item) {
            alert('找不到关键帧提示词数据');
            return;
        }
        value = JSON.stringify(item, null, 2);
    } else if (stepNum === 5) {
        const item = rawData.videoPromptList?.[index];
        value = typeof item === 'string' ? item : JSON.stringify(item, null, 2);
    } else {
        alert('该步骤不支持文本编辑');
        return;
    }

    const textEl = document.getElementById(`singleText_${stepNum}_${index}`);
    if (!textEl) return;

    textEl.outerHTML = `
        <div class="single-edit-area" id="singleEditWrap_${stepNum}_${index}">
            <textarea id="singleEditTextarea_${stepNum}_${index}" rows="10">${escapeHtmlForTextarea(value)}</textarea>
            <div class="single-edit-actions">
                <button class="save-btn" onclick="saveSingleEdit(${stepNum}, ${index})">💾 保存</button>
                <button class="cancel-btn" onclick="renderStepContent(${stepNum})">❌ 取消</button>
            </div>
        </div>
    `;
}

// 保存单项编辑
async function saveSingleEdit(step, index) {
    const stepNum = Number(step);
    const textarea = document.getElementById(`singleEditTextarea_${stepNum}_${index}`);
    if (!textarea) return;

    const newValue = textarea.value.trim();
    if (!newValue) {
        alert('内容不能为空');
        return;
    }

    try {
        const rawData = stepRawData[stepNum];
        if (!rawData) throw new Error('找不到当前步骤数据');

        if (stepNum === 3) {
            if (!Array.isArray(rawData.keyframePromptList)) {
                throw new Error('关键帧提示词数据格式错误');
            }

            let parsed;
            try {
                parsed = JSON.parse(newValue);
            } catch {
                throw new Error('步骤3现在是对象格式，请保持合法JSON，例如包含 startFramePrompt 和 endFramePrompt');
            }

            if (!parsed.startFramePrompt || !parsed.endFramePrompt) {
                throw new Error('关键帧提示词必须包含 startFramePrompt 和 endFramePrompt');
            }

            rawData.keyframePromptList[index] = parsed;
        }

        if (stepNum === 5) {
            if (!Array.isArray(rawData.videoPromptList)) {
                throw new Error('视频提示词数据格式错误');
            }

            let parsed;
            try {
                parsed = JSON.parse(newValue);
            } catch {
                parsed = {
                    shot_id: index + 1,
                    videoPrompt: newValue
                };
            }

            if (!parsed.videoPrompt) {
                throw new Error('视频提示词必须包含 videoPrompt');
            }

            rawData.videoPromptList[index] = parsed;
        }

        stepRawData[stepNum] = rawData;
        stepOutputs[stepNum] = formatStepResult(stepNum, rawData);

        await updateStepCache(stepNum, rawData);

        renderStepContent(stepNum);
        alert('✅ 单项内容已保存');
    } catch (error) {
        console.error('单项保存失败:', error);
        alert('保存失败：' + error.message);
    }
}

// 重新生成单个输出
async function regenerateSingleOutput(step, index) {
    const stepNum = Number(step);

    const nameMap = {
        3: '关键帧提示词',
        4: '图片',
        5: '视频提示词',
        6: '视频'
    };

    if (!confirm(`确定要重新生成第 ${index + 1} 个${nameMap[stepNum] || '内容'}吗？`)) {
        return;
    }

    try {
        setSingleItemLoading(stepNum, index, true);

        const taskId = await getLatestTaskId();

        const response = await fetch(`http://localhost:3001/api/video/task/${taskId}/single-regenerate`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                step: stepNum,
                index
            })
        });

        const result = await response.json();

        if (!result.success) {
            throw new Error(result.error || '单项重新生成失败');
        }

        const newData = result.data;

        if (stepNum === 3) {
            stepRawData[3].keyframePromptList[index] = newData;
            stepOutputs[3] = formatStepResult(3, stepRawData[3]);
        }

        if (stepNum === 4) {
            stepRawData[4].imageUrls[index] = newData.imageUrl;

            // 保证步骤4仍然带着提示词展示
            if (!stepRawData[4].imagePromptList) {
                stepRawData[4].imagePromptList = stepRawData[3]?.imagePromptList || [];
            }

            stepOutputs[4] = formatStepResult(4, stepRawData[4]);
        }

        if (stepNum === 5) {
            stepRawData[5].videoPromptList[index] = newData;
            stepOutputs[5] = formatStepResult(5, stepRawData[5]);
        }

        if (stepNum === 6) {
            if (!stepRawData[6].videoUrls) stepRawData[6].videoUrls = [];

            if (typeof stepRawData[6].videoUrls[index] === 'string') {
                stepRawData[6].videoUrls[index] = {
                    shot_id: index + 1,
                    videoUrl: newData.videoUrl
                };
            } else {
                stepRawData[6].videoUrls[index] = {
                    ...(stepRawData[6].videoUrls[index] || {}),
                    videoUrl: newData.videoUrl
                };
            }

            stepOutputs[6] = formatStepResult(6, stepRawData[6]);
        }

        renderStepContent(stepNum);
        alert('✅ 单项重新生成完成');
    } catch (error) {
        console.error('单项重新生成失败:', error);
        alert('重新生成失败：' + error.message);
        renderStepContent(stepNum);
    }
}

function setSingleItemLoading(step, index, loading) {
    const box = document.querySelector(`.output-item-box[data-step="${step}"][data-index="${index}"]`);
    if (!box) return;

    if (loading) {
        box.classList.add('single-loading');
        box.insertAdjacentHTML('beforeend', `
            <div class="single-loading-mask">
                ⏳ 正在重新生成第 ${index + 1} 项...
            </div>
        `);
    } else {
        box.classList.remove('single-loading');
        const mask = box.querySelector('.single-loading-mask');
        if (mask) mask.remove();
    }
}

async function getLatestTaskId() {
    const tasksResponse = await fetch('http://localhost:3001/api/video/tasks');
    const tasksData = await tasksResponse.json();

    if (!tasksData.success || tasksData.tasks.length === 0) {
        throw new Error('没有找到当前任务');
    }

    return tasksData.tasks[0].taskId;
}

// 从指定步骤开始清理后续步骤数据（例如在重新生成时调用）
function clearLocalStepsFrom(step) {
    Object.keys(stepOutputs).forEach(s => {
        if (Number(s) >= Number(step)) {
            delete stepOutputs[s];
            delete stepRawData[s];
        }
    });

    currentSelectedStep = step;
    stepOutputs[step] = null;

    updateStepCards();
    renderStepContent(step);
}

// 重新生成按钮
async function regenerateStep(step) {
    if (!confirm(`确定要重新生成步骤${step}（${STEP_LABELS[step]}）吗？`)) {
        return;
    }

    try {
        const taskId = await getCurrentTaskId();

        const response = await fetch(`http://localhost:3001/api/video/task/${taskId}/regenerate-step`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ step: Number(step) })
        });

        const result = await response.json();
        if (!result.success) {
            throw new Error(result.error || '重新生成初始化失败');
        }

        // 前端也要清理当前步骤及后续展示
        clearLocalStepsFrom(Number(step));

        // 从当前步骤重新跑
        await continueFromStep(taskId, Number(step));

    } catch (error) {
        console.error('重新生成失败:', error);
        alert('重新生成失败: ' + error.message);
    }
}

// 更新步骤缓存到后端
async function updateStepCache(step, data) {
    try {
        // 获取当前任务ID
        const tasksResponse = await fetch('http://localhost:3001/api/video/tasks');
        const tasksData = await tasksResponse.json();

        if (!tasksData.success || tasksData.tasks.length === 0) {
            throw new Error('没有找到当前任务');
        }

        const taskId = tasksData.tasks[0].taskId;

        // 将前端步骤号映射回后端步骤号
        let backendStep = Number(step);

        // 调用更新API
        const response = await fetch(`http://localhost:3001/api/video/task/${taskId}/step/${backendStep}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ data })
        });

        const result = await response.json();

        if (!result.success) {
            throw new Error(result.error || '更新失败');
        }

        console.log('✅ 缓存已更新到后端');
    } catch (error) {
        console.error('更新缓存失败:', error);
        throw error;
    }
}

// 重置步骤输出（例如在开始新任务时调用）
function resetStepOutputs() {
    stepOutputs = {};
    currentSelectedStep = null;
    document.getElementById('stepOutputCards').innerHTML = '';
    document.getElementById('stepOutputContent').innerHTML = '<p style="color: #999; text-align: center;">等待步骤完成...</p>';
}

// ==============================
// 获取所有任务列表
// ==============================
async function loadTasksList() {
    try {
        const response = await fetch('http://localhost:3001/api/video/tasks');
        const data = await response.json();

        if (!data.success) {
            console.error('获取任务列表失败:', data.error);
            return;
        }

        const tasksList = document.getElementById('tasksList');

        if (data.tasks.length === 0) {
            tasksList.innerHTML = '<p style="color: #999;">暂无任务历史</p>';
            return;
        }

        let html = '<div style="display: grid; gap: 10px;">';

        data.tasks.forEach(task => {
            const completedSteps = task.completedSteps.join(', ');
            const maxStep = Math.max(...task.completedSteps);
            const createdDate = new Date(task.createdAt).toLocaleString('zh-CN');
            const updatedDate = new Date(task.updatedAt).toLocaleString('zh-CN');

            // 检查是否是需要确认的任务
            const isPending = window.pendingConfirmation &&
                window.pendingConfirmation.taskId === task.taskId;

            // 根据是否需要确认来设置不同的样式和文本
            let buttonStyle, buttonText, buttonOnClick, buttonDisabled;

            if (isPending) {
                // 需要确认：紫色渐变背景 + 闪烁动画
                buttonStyle = `
                    padding: 10px 20px; 
                    font-size: 14px; 
                    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); 
                    color: white; 
                    border: none; 
                    border-radius: 5px; 
                    cursor: pointer; 
                    font-weight: 600;
                    animation: pulse 2s infinite;
                    box-shadow: 0 4px 15px rgba(102, 126, 234, 0.4);
                `;
                buttonText = `⏸️ 核对完成，继续生成(${window.pendingConfirmation.nextStep})`;
                buttonOnClick = `handleContinueWithConfirmation('${task.taskId}', ${window.pendingConfirmation.currentStep}, ${window.pendingConfirmation.nextStep})`;
            } else {
                // 普通继续：绿色背景
                buttonStyle = `
                    padding: 8px 16px; 
                    font-size: 13px; 
                    background: #28a745; 
                    color: white; 
                    border: none; 
                    border-radius: 5px; 
                    cursor: pointer; 
                    font-weight: 500;
                `;
                if (maxStep >= 8) {
                    buttonText = '✅ 已完成';
                    buttonOnClick = '';
                    buttonDisabled = true;
                } else {
                    buttonText = `▶️ 继续下一步(${maxStep + 1})`;
                    buttonOnClick = `continueFromStep('${task.taskId}', ${maxStep + 1})`;
                }
                buttonOnClick = `continueFromStep('${task.taskId}', ${maxStep + 1})`;
            }

            html += `
                <div style="border: 1px solid #ddd; padding: 12px; border-radius: 5px; background: #f9f9f9;">
                    <div style="margin-bottom: 8px;">
                        <strong>参数:</strong> ${task.inputs.role1} vs ${task.inputs.role2} | ${task.inputs.scene} | ${task.inputs.style}
                    </div>
                    <div style="margin-bottom: 8px; font-size: 12px; color: #666;">
                        <strong>已完成步骤:</strong> ${completedSteps} (最后: 步骤${maxStep})
                    </div>
                    <div style="margin-bottom: 10px; font-size: 12px; color: #999;">
                        创建: ${createdDate} | 更新: ${updatedDate}
                    </div>
                    ${isPending ? `<div style="margin-bottom: 10px; padding: 8px; background: #fff3cd; border-left: 4px solid #ffc107; border-radius: 4px; font-size: 13px; color: #856404;">
                        ⚠️ 步骤 ${window.pendingConfirmation.currentStep} (${STEP_LABELS[window.pendingConfirmation.currentStep]}) 已完成，请核对内容后继续
                    </div>` : ''}
                    <!-- 操作按钮 -->
                    <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                        <button 
                            onclick="${buttonOnClick}" 
                            ${buttonDisabled ? 'disabled' : ''}
                            style="${buttonStyle}">
                            ${buttonText}
                        </button>
                        <button onclick="deleteTask('${task.taskId}')" 
                                style="padding: 8px 16px; font-size: 13px; background: #dc3545; color: white; border: none; border-radius: 5px; cursor: pointer;">
                            🗑️ 删除任务
                        </button>
                    </div>
                </div>
            `;
        });

        html += '</div>';
        tasksList.innerHTML = html;

        // 添加CSS动画（如果还没有）
        if (!document.getElementById('pulseAnimation')) {
            const style = document.createElement('style');
            style.id = 'pulseAnimation';
            style.textContent = `
                @keyframes pulse {
                    0%, 100% { transform: scale(1); }
                    50% { transform: scale(1.05); }
                }
            `;
            document.head.appendChild(style);
        }
    } catch (error) {
        console.error('加载任务列表失败:', error);
    }
}

// ==============================
// 处理带确认的继续（合并了确认和继续逻辑）
// ==============================
async function handleContinueWithConfirmation(taskId, currentStep, nextStep) {
    try {
        console.log(`用户确认步骤${currentStep}，准备继续步骤${nextStep}`);

        // 发送确认请求到后端
        const response = await fetch('http://localhost:3001/api/video/confirm-step', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                taskId: taskId,
                step: currentStep
            })
        });

        const result = await response.json();

        if (!result.success) {
            throw new Error(result.error || '确认失败');
        }

        console.log(`✅ 步骤${currentStep}已确认，后端将自动继续执行步骤${nextStep}`);

        // 清除待确认状态
        window.pendingConfirmation = null;

        // 刷新任务列表，移除高亮
        loadTasksList();

    } catch (error) {
        console.error('确认步骤失败:', error);
        alert('确认失败: ' + error.message);
    }
}

// ==============================
// 删除任务
// ==============================
async function deleteTask(taskId) {
    if (!confirm('确定要删除这个任务吗？')) {
        return;
    }

    try {
        const response = await fetch(`http://localhost:3001/api/video/task/${taskId}`, {
            method: 'DELETE'
        });

        const data = await response.json();

        if (data.success) {
            alert('任务已删除');
            loadTasksList();
        } else {
            alert('删除失败: ' + data.error);
        }
    } catch (error) {
        console.error('删除任务失败:', error);
        alert('删除失败');
    }
}

// ==============================
// 清空所有缓存
// ==============================
async function clearAllCache() {
    if (!confirm('确定要清空所有缓存吗？这将删除所有任务历史！')) {
        return;
    }

    try {
        // 获取所有任务
        const response = await fetch('http://localhost:3001/api/video/tasks');
        const data = await response.json();

        if (data.success && data.tasks.length > 0) {
            // 删除每个任务
            for (const task of data.tasks) {
                await fetch(`http://localhost:3001/api/video/task/${task.taskId}`, {
                    method: 'DELETE'
                });
            }
        }

        // 清空步骤输出卡片
        resetStepOutputs();

        // 隐藏进度区域
        document.getElementById('progressSection').style.display = 'none';

        alert('所有缓存已清空');
        loadTasksList();
    } catch (error) {
        console.error('清空缓存失败:', error);
        alert('清空缓存失败');
    }
}

// ==============================
// 加载指定任务到步骤输出
// ==============================
// async function loadTaskToStepOutput(taskId) {
//     try {
//         console.log('🔄 加载任务到步骤输出:', taskId);

//         // 获取任务详情
//         const taskResponse = await fetch(`http://localhost:3001/api/video/task/${taskId}`);
//         const taskData = await taskResponse.json();

//         if (!taskData.success) {
//             alert('获取任务详情失败');
//             return;
//         }

//         const task = taskData.task;

//         // 清空当前步骤输出
//         resetStepOutputs();

//         // 获取已完成的步骤列表
//         const completedSteps = Object.keys(task.steps || {}).map(Number).filter(n => !isNaN(n));

//         if (completedSteps.length === 0) {
//             alert('该任务没有已完成的步骤');
//             return;
//         }

//         // 显示进度区域
//         document.getElementById('progressSection').style.display = 'block';

//         // 加载每个已完成步骤的数据
//         let firstVisibleStep = null;

//         completedSteps.sort((a, b) => a - b).forEach(step => {
//             const stepInfo = task.steps[step];
//             if (!stepInfo || !stepInfo.data) return;

//             const stepData = stepInfo.data;

//             // 根据步骤类型构建result对象
//             let result = null;

//             switch (step) {
//                 case 1:
//                     if (stepData.storyResult) {
//                         result = { storyResult: stepData.storyResult };
//                     }
//                     break;
//                 case 2:
//                     if (stepData.shotScript) {
//                         result = { shotScript: stepData.shotScript };
//                     }
//                     break;
//                 case 3:
//                     if (stepData.keyframePromptList) {
//                         result = { keyframePromptList: stepData.keyframePromptList };
//                     }
//                     break;
//                 case 4:
//                     if (stepData.keyframeImageList) {
//                         const step3Data = task.steps[3]?.data;
//                         result = {
//                             keyframeImageList: stepData.keyframeImageList,
//                             keyframePromptList: step3Data?.keyframePromptList || []
//                         };
//                     }
//                     break;
//                 case 5:
//                     if (stepData.videoPromptList) {
//                         result = { videoPromptList: stepData.videoPromptList };
//                     }
//                     break;
//                 case 6:
//                     if (stepData.videoUrls) {
//                         const step5Data = task.steps[5]?.data;
//                         const step4Data = task.steps[4]?.data;
//                         result = {
//                             videoUrls: stepData.videoUrls,
//                             videoPromptList: step5Data?.videoPromptList || []
//                         };
//                         // 首尾帧从后端的步骤6结果中获取（后端在生成视频时会提取并返回）
//                         if (step4Data.keyframeImageList) {
//                             result.firstFrames = stepData.firstFrames;
//                             result.lastFrames = stepData.lastFrames;
//                         }
//                     }
//                     break;
//                 case 7:
//                 case 8:
//                     // 步骤7（拼接视频）和步骤8（添加BGM）不在前端显示
//                     return;
//             }

//             if (result) {
//                 // 确定前端显示的步骤号
//                 let visibleStep = step;

//                 addStepOutput(visibleStep, `✅ ${STEP_LABELS[visibleStep]}`, result, false);

//                 if (firstVisibleStep === null) {
//                     firstVisibleStep = visibleStep;
//                 }

//                 const node = document.querySelector(`.progress-node[data-step="${visibleStep}"]`);
//                 if (node) {
//                     node.classList.add('completed');
//                 }
//             }
//         });

//         // 选中第一个步骤
//         if (firstVisibleStep !== null) {
//             selectStepCard(firstVisibleStep);
//         }

//         console.log(`✅ 已加载任务 ${taskId} 的数据`);
//     } catch (error) {
//         console.error('加载任务失败:', error);
//         alert('加载任务失败: ' + error.message);
//     }
// }

// ==============================
// 初始化加载缓存数据到页面
// ==============================
async function loadLatestTaskCache() {
    try {
        console.log('🔄 开始加载最新任务缓存...');
        const response = await fetch('http://localhost:3001/api/video/tasks');
        const data = await response.json();

        console.log('📋 任务列表响应:', data);

        if (!data.success || data.tasks.length === 0) {
            console.log('⚠️ 没有任务或获取失败');
            return;
        }

        // 获取最新的任务（第一个）
        const latestTask = data.tasks[0];
        const taskId = latestTask.taskId;

        console.log('📌 最新任务ID:', taskId);
        console.log('✅ 已完成步骤:', latestTask.completedSteps);

        // 获取任务详情
        const taskResponse = await fetch(`http://localhost:3001/api/video/task/${taskId}`);
        const taskData = await taskResponse.json();

        console.log('📦 任务详情响应:', taskData);

        if (!taskData.success) {
            console.log('⚠️ 获取任务详情失败');
            return;
        }

        const task = taskData.task;

        console.log('🔍 当前任务步骤已缓存数据:', task.steps);

        // 获取已完成的步骤列表
        const completedSteps = Object.keys(task.steps || {}).map(Number).filter(n => !isNaN(n));
        console.log(`📊 已完成${completedSteps.length}个步骤`);

        if (completedSteps.length === 0) {
            console.log('⚠️ 没有已完成的步骤');
            return;
        }

        // 显示进度区域
        document.getElementById('progressSection').style.display = 'block';

        // 加载每个已完成步骤的数据
        let firstVisibleStep = null;

        console.log('🔄 开始遍历已完成步骤...');


        completedSteps.sort((a, b) => a - b).forEach(step => {
            console.log(`\n处理步骤 ${step}:`);

            const stepInfo = task.steps[step];
            if (!stepInfo || !stepInfo.data) return;

            const stepData = stepInfo.data;
            console.log(`\n步骤 ${step}的数据:`, stepData);

            // 根据步骤类型构建result对象
            let result = null;

            // 渲染数据到页面
            switch (step) {
                // 故事生成
                case 1:
                    if (stepData.storyResult) {
                        result = { storyResult: stepData.storyResult };
                    }
                    break;
                // 脚本分镜生成
                case 2:
                    if (stepData.shotScript) {
                        result = { shotScript: stepData.shotScript };
                    }
                    break;
                // 关键帧提示词生成
                case 3:
                    if (stepData.keyframePromptList) {
                        result = { keyframePromptList: stepData.keyframePromptList };
                    }
                    break;
                // 图片生成+对应关键帧提示词
                case 4:
                    if (stepData.keyframeImageList) {
                        // 需要同时获取步骤3的keyframePromptList
                        const step3Data = task.steps[3]?.data;
                        result = {
                            keyframeImageList: stepData.keyframeImageList,
                            keyframePromptList: step3Data?.keyframePromptList || []
                        };
                    }
                    break;
                // 视频提示词生成
                case 5:
                    if (stepData.videoPromptList) {
                        result = { videoPromptList: stepData.videoPromptList };
                    }
                    break;
                // 视频生成+视频提示词+首尾帧图片）
                case 6:
                    if (stepData.videoUrls) {
                        // 需要获取步骤5的提示词和步骤4的首尾帧图片
                        const step4Data = task.steps[4]?.data;
                        const step5Data = task.steps[5]?.data;

                        // // 先调用函数，拿到返回的 { firstFrames, lastFrames }
                        // const { startImageUrl, endImageUrl } = getFirstLastFrames(step4Data?.keyframeImageList || []);

                        // 正常解构赋值
                        result = {
                            videoUrls: stepData.videoUrls,
                            videoPromptList: step5Data?.videoPromptList || [],
                            keyframeImageList: step4Data?.keyframeImageList || []
                        };
                    }
                    break;
            }

            if (result) {
                // 不自动选中，只添加到输出列表
                addStepOutput(step, `✅ ${STEP_LABELS[step]}（从缓存加载）`, result, false);

                // 记录第一个可见步骤
                if (firstVisibleStep === null) {
                    firstVisibleStep = step;
                }

                // 更新进度节点为完成状态
                const node = document.querySelector(`.progress-node[data-step="${step}"]`);
                if (node) {
                    node.classList.add('completed');
                }
            }
        });

        // 加载完所有步骤后，选中第一个步骤
        if (firstVisibleStep !== null) {
            selectStepCard(firstVisibleStep);
        }

        console.log(`✅ 已加载最新任务 ${taskId} 的缓存数据`);
    } catch (error) {
        console.error('加载最新任务缓存失败:', error);
    }
}

// ==============================
// 显示"继续下一步"提示（高亮任务列表中的按钮）
// ==============================
function showContinueButton(taskId, currentStep, nextStep) {
    console.log(`步骤${currentStep}完成，等待用户确认后继续步骤${nextStep}`);

    // 标记该任务需要确认
    window.pendingConfirmation = {
        taskId: taskId,
        currentStep: currentStep,
        nextStep: nextStep
    };

    // 刷新任务列表，高亮显示需要确认的按钮
    loadTasksList();
}

// ==============================
// 页面加载时初始化
// ==============================
document.addEventListener('DOMContentLoaded', () => {
    // 加载任务列表
    loadTasksList();

    // 加载最新任务的缓存数据
    loadLatestTaskCache();

    // 刷新任务列表按钮
    document.getElementById('refreshTasksBtn').addEventListener('click', loadTasksList);

    // 清空缓存按钮
    document.getElementById('clearCacheBtn').addEventListener('click', clearAllCache);
});


// ==============================
// 开始生成按钮-从头生成
// ==============================
document.getElementById('generateBtn').addEventListener('click', async () => {
    const role1 = document.getElementById('role1').value;
    const role2 = document.getElementById('role2').value;
    const scene = document.getElementById('scene').value;
    const style = document.getElementById('style').value;
    const bgm = document.getElementById('bgm').value;

    if (!role1 || !role2 || !scene || !style) {
        alert('请填写所有字段！');
        return;
    }

    // 显示进度
    const progressSection = document.getElementById('progressSection');
    const resultSection = document.getElementById('resultSection');
    const progressLog = document.getElementById('progressLog');
    const finalVideo = document.getElementById('finalVideo');
    const downloadLink = document.getElementById('downloadLink');

    progressSection.style.display = 'block';
    resultSection.style.display = 'none';
    progressLog.innerHTML = '';

    // 重置所有节点状态
    const resetProgressNodes = () => {
        document.querySelectorAll('.progress-node').forEach(node => {
            node.classList.remove('completed', 'active');
        });
    };


    //设置当前步骤为【生成中 active】
    const setStepActive = (step) => {
        if (!step) return;
        const node = document.querySelector(`.progress-node[data-step="${step}"]`);
        if (node) {
            node.classList.remove('completed');
            node.classList.add('active');
        }
    };

    // 设置当前步骤为【已完成 completed】
    const setStepCompleted = (step) => {
        if (!step) return;
        const node = document.querySelector(`.progress-node[data-step="${step}"]`);
        if (node) {
            node.classList.remove('active');
            node.classList.add('completed');
        }
    };

    const startStep = 1; // 从步骤1开始生成

    // 日志输出（支持多行消息）
    const log = (msg) => {
        const lines = msg.split('\n').filter(line => line.trim() !== '');
        lines.forEach(line => {
            const timestamp = new Date().toLocaleTimeString();
            const logEntry = document.createElement('div');
            logEntry.textContent = `[${timestamp}] ${line}`;
            logEntry.style.marginBottom = '2px';
            progressLog.appendChild(logEntry);
        });
        progressLog.scrollTop = progressLog.scrollHeight;
    };

    // 进度条更新
    const updateProgressBar = (percentage) => {
        let progressBar = document.getElementById('progressBar');
        if (!progressBar) {
            progressBar = document.createElement('div');
            progressBar.id = 'progressBar';
            progressBar.style.cssText = 'width: 0%; height: 4px; background: #007bff; transition: width 0.3s; margin-bottom: 10px;';
            progressSection.insertBefore(progressBar, progressSection.firstChild);
        }
        if (typeof percentage === 'number') {
            progressBar.style.width = percentage + '%';
        }
    };

    try {
        // 重置所有状态
        resetProgressNodes();
        resetStepOutputs();
        updateProgressBar(0);

        log("任务开始生成中...");

        // 构建查询参数
        const params = new URLSearchParams({
            role1,
            role2,
            scene,
            style,
            bgmKeyword: bgm
        });

        // 使用 EventSource 连接 SSE 流
        const eventSource = new EventSource(`http://localhost:3001/api/video/generate-full-video-stream?${params}`);

        eventSource.onmessage = (event) => {
            const data = JSON.parse(event.data);
            console.log("SSE消息:", data);
            // 更新进度条
            updateProgressBar(0);

            // 1. 步骤正在生成 → 显示加载
            if (data.step && data.result === null && stepOutputs[data.step] === undefined) {
                stepOutputs[data.step] = null; // 标记为【正在生成】
                updateStepCards();
                selectStepCard(data.step);
            }

            // 2. ✅ 步骤生成完成 → 强制渲染内容、标记完成（最优先）
            if (data.step && data.message.includes('✅') && data.result) {
                setStepCompleted(data.step);
                addStepOutput(data.step, data.message, data.result, true);
                selectStepCard(data.step);
            }

            // 3. ⏸️ 等待用户确认 → 只处理逻辑，不碰界面
            if (data.result?.waitingForConfirmation) {
                window.currentTaskId = data.result.taskId;

                window.pendingConfirmation = {
                    taskId: data.result.taskId,
                    currentStep: data.step,
                    nextStep: data.result.nextStep
                };

                showContinueButton(data.result.taskId, data.step, data.result.nextStep);
                log(data.message);
                return;
            }

            // 4. 输出日志
            log(data.message);

            // 全部完成
            if (data.step === 'complete') {
                eventSource.close();

                // 所有节点标记完成
                document.querySelectorAll('.progress-node').forEach(node => {
                    node.classList.remove('active');
                    node.classList.add('completed');
                });

                resultSection.style.display = 'block';
                if (data.result) {
                    finalVideo.src = data.result.finalVideoUrl;
                    downloadLink.href = data.result.finalVideoUrl;
                    downloadLink.innerText = '下载最终视频';
                }

                loadTasksList();
            } else if (data.step === 'error') {
                eventSource.close();
                alert('执行失败：' + data.message);
            }
        };

        eventSource.onerror = (error) => {
            eventSource.close();
            log('❌ 连接错误');
            alert('连接失败，请重试');
        };

    } catch (err) {
        log(`❌ 错误：` + err.message);
        alert('执行失败：' + err.message);
    }
});

// ==============================
// 继续下一步按钮
// ==============================
async function continueFromStep(taskId, startStep) {
    const role1 = document.getElementById('role1').value;
    const role2 = document.getElementById('role2').value;
    const scene = document.getElementById('scene').value;
    const style = document.getElementById('style').value;
    const bgm = document.getElementById('bgm').value;

    if (!role1 || !role2 || !scene || !style) {
        alert('请填写所有字段！');
        return;
    }

    // 历史进度显示
    const progressSection = document.getElementById('progressSection');
    const resultSection = document.getElementById('resultSection');
    const progressLog = document.getElementById('progressLog');

    progressSection.style.display = 'block';
    resultSection.style.display = 'none';

    // 进度条更新
    const updateProgressBar = (percentage) => {
        let progressBar = document.getElementById('progressBar');
        if (!progressBar) {
            progressBar = document.createElement('div');
            progressBar.id = 'progressBar';
            progressBar.style.cssText = 'width: 0%; height: 4px; background: #007bff; transition: width 0.3s; margin-bottom: 10px;';
            progressSection.insertBefore(progressBar, progressSection.firstChild);
        }
        progressBar.style.width = percentage + '%';
    };

    // 日志输出
    const log = (msg) => {
        const lines = msg.split('\n').filter(line => line.trim() !== '');
        lines.forEach(line => {
            const timestamp = new Date().toLocaleTimeString();
            const logEntry = document.createElement('div');
            logEntry.textContent = `[${timestamp}] ${line}`;
            logEntry.style.marginBottom = '2px';
            progressLog.appendChild(logEntry);
        });
        progressLog.scrollTop = progressLog.scrollHeight;
    };

    // 设置当前步骤为【生成中 active】
    const setStepActive = (step) => {
        if (!step) return;
        const node = document.querySelector(`.progress-node[data-step="${step}"]`);
        if (node) {
            node.classList.remove('completed');
            node.classList.add('active');
        }
    };

    // 设置当前步骤为【已完成 completed】
    const setStepCompleted = (step) => {
        if (!step) return;
        const node = document.querySelector(`.progress-node[data-step="${step}"]`);
        if (node) {
            node.classList.remove('active');
            node.classList.add('completed');
        }
    };

    // 初始化：前面步骤=已完成,当前步骤=生成中
    const initProgressNodes = (startStep) => {
        for (let i = 1; i < startStep; i++) {
            const node = document.querySelector(`.progress-node[data-step="${i}"]`);
            if (node) {
                node.classList.remove('active');
                node.classList.add('completed');
            }
        }
        setStepActive(startStep);
        console.log(`已初始化步骤状态：步骤${startStep - 1}标记为已完成，步骤${startStep}标记为生成中`);
    };

    try {
        console.log("startStep", startStep);

        // 初始化步骤状态（点击继续时立即生效）
        initProgressNodes(startStep);

        log(`------------------------------`);
        log(`从步骤${startStep}继续生成视频...`);

        // 构建查询参数
        const params = new URLSearchParams({
            role1,
            role2,
            scene,
            style,
            bgmKeyword: bgm,
            taskId,
            startStep
        });

        // 使用 EventSource 连接 SSE 流
        const eventSource = new EventSource(`http://localhost:3001/api/video/generate-full-video-stream?${params}`);

        eventSource.onmessage = (event) => {
            const data = JSON.parse(event.data);
            console.log("sse发送的消息", data);

            // 更新进度条
            if (typeof data.percentage === 'number') {
                updateProgressBar(data.percentage);
            }

            // 1. 步骤正在生成 → 显示加载
            if (data.step && data.result === null && stepOutputs[data.step] === undefined) {
                stepOutputs[data.step] = null;
                updateStepCards();
                selectStepCard(data.step);
            }

            // 2. ✅ 步骤生成完成 → 强制渲染内容、标记完成（最优先）
            if (data.step && data.message.includes('✅') && data.result) {
                setStepCompleted(data.step);
                addStepOutput(data.step, data.message, data.result, true);
                selectStepCard(data.step);
            }

            // 3. ⏸️ 等待用户确认 → 只处理逻辑，不碰界面
            if (data.result?.waitingForConfirmation) {
                window.currentTaskId = data.result.taskId;

                window.pendingConfirmation = {
                    taskId: data.result.taskId,
                    currentStep: data.step,
                    nextStep: data.result.nextStep
                };

                showContinueButton(data.result.taskId, data.step, data.result.nextStep);
                log(data.message);
                return;
            }

            // 4. 输出日志
            log(data.message);

            // 全部生成完成
            if (data.step === 'complete') {
                eventSource.close();
                // 所有节点标记为已完成
                document.querySelectorAll('.progress-node').forEach(node => {
                    node.classList.remove('active');
                    node.classList.add('completed');
                });

                resultSection.style.display = 'block';
                if (data.result) {
                    document.getElementById('finalVideo').src = data.result.finalVideoUrl;
                    document.getElementById('downloadLink').href = data.result.finalVideoUrl;
                    document.getElementById('downloadLink').innerText = '下载最终视频';
                }

                loadTasksList();
            } else if (data.step === 'error') {
                eventSource.close();
                alert('执行失败：' + data.message);
            }
        };

        eventSource.onerror = (error) => {
            console.error('连接错误:', error);
            eventSource.close();
            log('❌ 连接错误');
            alert('连接失败，请重试');
        };

    } catch (err) {
        log(`❌ 错误：${err.message}`);
        alert('执行失败：' + err.message);
    }
}