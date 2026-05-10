const { createApp, nextTick } = Vue;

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

const API_BASE = 'http://localhost:3001/api/video';

function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function escapeHtmlForTextarea(text) {
  return escapeHtml(text);
}

function formatDate(dateStr) {
  if (!dateStr) return '未知';
  try {
    return new Date(dateStr).toLocaleString('zh-CN');
  } catch {
    return String(dateStr);
  }
}

function formatRuleList(list) {
  if (!Array.isArray(list) || list.length === 0) return '<p class="empty-text">暂无</p>';
  return `<ul class="rule-list">${list.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
}

function formatInfoItem(label, value) {
  return `<div class="scene-item"><div class="scene-label">${escapeHtml(label)}</div><div class="scene-text">${escapeHtml(value || '暂无')}</div></div>`;
}

function formatRoleLine(label, value) {
  if (!value) return '';
  return `<div class="role-line"><span class="role-line-label">${escapeHtml(label)}：</span><span class="role-line-text">${escapeHtml(value)}</span></div>`;
}

function formatShotField(label, value) {
  return `<div class="shot-field"><div class="shot-field-label">${escapeHtml(label)}</div><div class="shot-field-text">${escapeHtml(value || '暂无')}</div></div>`;
}

function formatStoryParagraphs(text) {
  if (!text) return '<p>无故事内容</p>';
  const safeText = escapeHtml(text);
  const sentences = safeText.split(/(?<=[。！？])/).map(item => item.trim()).filter(Boolean);
  if (sentences.length <= 3) return `<p>${safeText}</p>`;
  const paragraphs = [];
  let current = '';
  sentences.forEach((sentence, index) => {
    current += sentence;
    if ((index + 1) % 3 === 0) {
      paragraphs.push(current);
      current = '';
    }
  });
  if (current) paragraphs.push(current);
  return paragraphs.map(p => `<p>${p}</p>`).join('');
}

function getFirstLastFrames(imageUrls) {
  if (!Array.isArray(imageUrls) || imageUrls.length < 2) return { firstFrames: [], lastFrames: [] };
  const firstFrames = [];
  const lastFrames = [];
  for (let i = 0; i < imageUrls.length - 1; i++) {
    if (!imageUrls[i] || !imageUrls[i + 1]) continue;
    firstFrames.push(imageUrls[i]);
    lastFrames.push(imageUrls[i + 1]);
  }
  return { firstFrames, lastFrames };
}

createApp({
  data() {
    return {
      stepLabels: STEP_LABELS,
      form: {
        role1: '四岁女孩，来自大唐，叫兕子',
        role2: '现代网文写手，20岁青年',
        scene: '大唐兕子通过玉佩穿越到现代青年家里',
        style: '漫剧风',
        bgm: '无'
      },
      isGenerating: false,
      showProgressSection: false,
      showResultSection: false,
      progressBar: 0,
      logs: [],
      tasks: [],
      pendingConfirmation: null,
      currentTaskId: null,
      stepOutputs: {},
      stepRawData: {},
      currentSelectedStep: null,
      isEditing: false,
      currentEditingItem: null,
      modal: {
        show: false,
        type: '',
        index: null,
        prompt: '',
        editPromptValue: '',
        isEditingPrompt: false,
        firstFrame: '',
        lastFrame: ''
      },
      currentModalSource: null,
      eventSource: null
    };
  },
  computed: {
    stepCards() {
      return Object.keys(this.stepOutputs)
        .map(Number)
        .sort((a, b) => a - b)
        .map(step => ({
          step,
          label: this.stepLabels[step] || '处理中',
          isActive: Number(this.currentSelectedStep) === Number(step)
        }));
    },
    stepStatuses() {
      const statuses = {};
      for (let i = 1; i <= 8; i++) statuses[i] = '';
      this.stepCards.forEach(card => {
        if (this.stepOutputs[card.step] === null) {
          statuses[card.step] = 'active';
        } else {
          statuses[card.step] = 'completed';
        }
      });
      return statuses;
    },
    currentStepContent() {
      if (this.currentSelectedStep === null) return null;
      return this.stepOutputs[Number(this.currentSelectedStep)];
    },
    currentStepRawData() {
      if (this.currentSelectedStep === null) return null;
      return this.stepRawData[Number(this.currentSelectedStep)] || null;
    },
    editableText() {
      if (!this.currentStepRawData || this.currentSelectedStep === null) return '';
      return this.getEditableText(Number(this.currentSelectedStep), this.currentStepRawData);
    },
    finalVideoUrl() {
      return this.stepRawData[6]?.finalVideoUrl || this.stepRawData[6]?.videoUrl || '';
    },
    downloadUrl() {
      return this.finalVideoUrl;
    }
  },
  mounted() {
    this.bindWindowApis();
    this.loadTasksList();
    this.loadLatestTaskCache();
  },
  methods: {
    bindWindowApis() {
      const api = {
        regenerateStep: this.regenerateStep,
        enterEditMode: this.enterEditMode,
        cancelEdit: this.cancelEdit,
        saveEdit: this.saveEdit,
        regenerateSingleOutput: this.regenerateSingleOutput,
        enterSingleEdit: this.enterSingleEdit,
        saveSingleEdit: this.saveSingleEdit,
        renderStepContent: this.renderStepContent,
        regenerateSingleFrameImage: this.regenerateSingleFrameImage,
        showImagePrompt: this.showImagePrompt,
        editImagePrompt: this.startEditModalPrompt,
        saveImagePromptEdit: this.saveModalImagePromptEdit,
        cancelImagePromptEdit: this.cancelModalPromptEdit,
        regenerateSingleImage: this.regenerateSingleImage,
        showVideoInfo: this.showVideoInfo,
        editVideoPrompt: this.startEditModalPrompt,
        saveVideoPromptEdit: this.saveModalVideoPromptEdit,
        cancelVideoPromptEdit: this.cancelModalPromptEdit,
        regenerateSingleVideo: this.regenerateSingleVideo,
        continueFromStep: this.continueFromStep,
        deleteTask: this.deleteTask,
        handleContinueWithConfirmation: this.handleContinueWithConfirmation
      };
      Object.assign(window, api, {
        currentTaskId: this.currentTaskId,
        pendingConfirmation: this.pendingConfirmation
      });
    },
    addLog(message, type = 'info') {
      const lines = String(message || '').split('\n').filter(line => line.trim() !== '');
      const time = new Date().toLocaleTimeString();
      lines.forEach(line => this.logs.push({ time: `[${time}]`, message: line, type }));
      this.scrollLogsToBottom();
    },
    scrollLogsToBottom() {
      nextTick(() => {
        const el = this.$refs.logContainer;
        if (el) el.scrollTop = el.scrollHeight;
      });
    },
    formatDate(dateStr) {
      return formatDate(dateStr);
    },
    isEditableStep(step) {
      return [1, 2, 3, 5].includes(Number(step));
    },
    getMaxStep(task) {
      if (!task || !Array.isArray(task.completedSteps) || task.completedSteps.length === 0) return 0;
      return Math.max(...task.completedSteps.map(Number).filter(n => !Number.isNaN(n)));
    },
    isPendingTask(task) {
      return !!(this.pendingConfirmation && this.pendingConfirmation.taskId === task.taskId);
    },
    async fetchJson(url, options) {
      const resp = await fetch(url, options);
      const data = await resp.json();
      return data;
    },
    async getCurrentTaskId() {
      if (this.currentTaskId) return this.currentTaskId;
      if (this.pendingConfirmation?.taskId) {
        this.currentTaskId = this.pendingConfirmation.taskId;
        return this.currentTaskId;
      }
      const data = await this.fetchJson(`${API_BASE}/tasks`);
      if (!data.success || !Array.isArray(data.tasks) || data.tasks.length === 0) {
        throw new Error('没有找到当前任务');
      }
      const sorted = [...data.tasks].sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
      this.currentTaskId = sorted[0].taskId;
      window.currentTaskId = this.currentTaskId;
      return this.currentTaskId;
    },
    async getLatestTaskId() {
      const data = await this.fetchJson(`${API_BASE}/tasks`);
      if (!data.success || !data.tasks?.length) throw new Error('没有找到当前任务');
      return data.tasks[0].taskId;
    },
    updateStepCards() {
      this.stepOutputs = { ...this.stepOutputs };
    },
    selectStepCard(step) {
      this.currentSelectedStep = Number(step);
      this.isEditing = false;
      this.renderStepContent(step);
    },
    renderStepContent(step) {
      this.currentSelectedStep = Number(step);
      if (this.stepOutputs[step] === null) return;
      if (this.stepOutputs[step] === undefined) return;
    },
    addStepOutput(step, message, result = null, autoSelect = true) {
      const stepNum = Number(step);
      if (result) {
        this.stepOutputs[stepNum] = this.formatStepResult(stepNum, result);
        this.stepRawData[stepNum] = result;
      }
      this.updateStepCards();
      if (autoSelect || this.currentSelectedStep === null) this.selectStepCard(stepNum);
    },
    formatStepResult(step, result) {
      const stepNum = Number(step);
      if (!result) return '<p style="color:#999;text-align:center;">暂无输出内容</p>';
      switch (stepNum) {
        case 1: return this.formatStoryResult(result);
        case 2: return this.formatShotScriptResult(result);
        case 3: return this.formatImagePromptsResult(result);
        case 4: return this.formatImagesResult(result);
        case 5: return this.formatVideoPromptsResult(result);
        case 6: return this.formatVideosResult(result);
        case 7: return this.formatVideoEditingResult(result);
        default: return `<pre>${escapeHtml(JSON.stringify(result, null, 2))}</pre>`;
      }
    },
    formatStoryResult(result) {
      const storyResult = result.storyResult || result;
      if (!storyResult) return '<p class="empty-text">无故事内容</p>';
      const story = storyResult.story || '无故事内容';
      const storyCore = storyResult.story_core || '';
      const emotionArc = storyResult.main_emotion_arc || '';
      const motifs = Array.isArray(storyResult.key_visual_motifs) ? storyResult.key_visual_motifs : [];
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
            ${storyCore ? `<div class="story-core-card"><div class="story-core-label">故事核心</div><div class="story-core-text">${escapeHtml(storyCore)}</div></div>` : ''}
          </div>
          <div class="story-main-grid">
            <div class="story-content-card">
              <div class="story-section-title"><span>完整故事</span></div>
              <div class="story-full-text">${formatStoryParagraphs(story)}</div>
            </div>
            <div class="story-side-panel">`;
      if (emotionArc) html += `<div class="story-mini-card"><div class="story-mini-title">情绪弧线</div><div class="story-mini-text">${escapeHtml(emotionArc)}</div></div>`;
      if (motifs.length > 0) {
        html += `<div class="story-mini-card"><div class="story-mini-title">关键视觉母题</div><div class="motif-list">${motifs.map((item, index) => `<div class="motif-item"><span class="motif-index">${index + 1}</span><span>${escapeHtml(item)}</span></div>`).join('')}</div></div>`;
      }
      if (rhythm) html += `<div class="story-mini-card"><div class="story-mini-title">建议视频节奏</div><div class="story-mini-text">${escapeHtml(rhythm)}</div></div>`;
      html += `</div></div></div>`;
      return html;
    },
    formatShotScriptResult(result) {
      const shotScript = result.shotScript || result;
      if (!shotScript) return '无分镜脚本数据';
      const { visual_bible = {}, scene_detail = {}, roles = [], shot_lists = [] } = shotScript;
      let html = '<div class="shot-script-container">';
      html += `
        <div class="shot-section shot-overview">
          <div class="shot-section-title"><span class="section-icon">🎬</span><span>分镜脚本总览</span></div>
          <div class="overview-card">
            <div class="overview-main"><div class="overview-label">故事核心</div><div class="overview-text">${escapeHtml(visual_bible.story_core || '暂无')}</div></div>
            <div class="overview-grid">
              <div class="overview-item"><div class="overview-item-label">视觉风格</div><div class="overview-item-text">${escapeHtml(visual_bible.visual_style || '暂无')}</div></div>
              <div class="overview-item"><div class="overview-item-label">色彩基调</div><div class="overview-item-text">${escapeHtml(visual_bible.color_palette || '暂无')}</div></div>
              <div class="overview-item"><div class="overview-item-label">光影规则</div><div class="overview-item-text">${escapeHtml(visual_bible.lighting_rule || '暂无')}</div></div>
              <div class="overview-item"><div class="overview-item-label">镜头规则</div><div class="overview-item-text">${escapeHtml(visual_bible.camera_rule || '暂无')}</div></div>
              <div class="overview-item"><div class="overview-item-label">运动规则</div><div class="overview-item-text">${escapeHtml(visual_bible.motion_rule || '暂无')}</div></div>
            </div>
          </div>
        </div>
        <div class="shot-section rules-section">
          <div class="rule-box"><div class="rule-title">✅ 连续性规则</div>${formatRuleList(visual_bible.continuity_rules)}</div>
          <div class="rule-box negative-rule-box"><div class="rule-title">🚫 禁止项</div>${formatRuleList(visual_bible.negative_rules)}</div>
        </div>
        <div class="shot-section">
          <div class="shot-section-title"><span class="section-icon">🏞️</span><span>场景设定</span></div>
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
          ${scene_detail.consistency_prompt ? `<div class="consistency-prompt"><div class="mini-title">场景一致性提示词</div><div class="prompt-content">${escapeHtml(scene_detail.consistency_prompt)}</div></div>` : ''}
        </div>
        <div class="shot-section">
          <div class="shot-section-title"><span class="section-icon">👥</span><span>角色设定</span></div>`;
      if (Array.isArray(roles) && roles.length > 0) {
        html += `<div class="role-grid">${roles.map(role => `
          <div class="role-card">
            <div class="role-header">
              <div>
                <div class="role-name">${escapeHtml(role.name || '未命名角色')}</div>
                <div class="role-meta">${escapeHtml(role.gender || '')}${role.age ? `｜${escapeHtml(role.age)}` : ''}${role.identity ? `｜${escapeHtml(role.identity)}` : ''}</div>
              </div>
              <div class="role-id">${escapeHtml(role.id || '')}</div>
            </div>
            ${formatRoleLine('外貌', role.appearance)}
            ${formatRoleLine('服装', role.costume)}
            ${formatRoleLine('道具', role.props)}
            ${formatRoleLine('气质', role.temperament)}
            ${role.consistency_prompt ? `<div class="role-prompt"><div class="mini-title">角色一致性提示词</div><div class="prompt-content">${escapeHtml(role.consistency_prompt)}</div></div>` : ''}
          </div>`).join('')}</div>`;
      } else {
        html += '<p class="empty-text">无角色信息</p>';
      }
      html += `</div>
        <div class="shot-section">
          <div class="shot-section-title"><span class="section-icon">📋</span><span>分镜列表</span><span class="shot-count">${Array.isArray(shot_lists) ? shot_lists.length : 0} 个镜头</span></div>`;
      if (Array.isArray(shot_lists) && shot_lists.length > 0) {
        html += `<div class="shot-list">${shot_lists.map((shot, idx) => {
          const shotId = shot.shot_id || idx + 1;
          return `<div class="shot-card output-item-box" data-step="2" data-index="${idx}">
            <div class="shot-card-header">
              <div>
                <div class="shot-title">镜头 ${shotId}</div>
                <div class="shot-subtitle">${escapeHtml(shot.camera_size || '未设置景别')}${shot.camera_angle ? `｜${escapeHtml(shot.camera_angle)}` : ''}${shot.duration ? `｜${escapeHtml(shot.duration)} 秒` : ''}</div>
              </div>
              <div class="shot-actions">
                <button class="regenerate-btn" onclick="regenerateSingleOutput(2, ${idx})">🔄 重新生成</button>
                <button class="edit-btn" onclick="enterSingleEdit(2, ${idx})">✏️ 编辑</button>
              </div>
            </div>
            <div class="shot-highlight"><div class="highlight-label">剧情功能</div><div class="highlight-text">${escapeHtml(shot.narrative_function || '暂无')}</div></div>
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
              <div class="motion-item"><div class="mini-title">视频动作提示</div><div class="prompt-content">${escapeHtml(shot.video_motion_hint || '暂无')}</div></div>
              <div class="motion-item"><div class="mini-title">镜头运动提示</div><div class="prompt-content">${escapeHtml(shot.camera_motion_hint || '暂无')}</div></div>
            </div>
            <details class="continuity-details"><summary>查看镜头衔接信息</summary><div class="continuity-content">${formatShotField('承接上一镜头', shot.continuity_from_previous)}${formatShotField('衔接下一镜头', shot.continuity_to_next)}</div></details>
          </div>`;
        }).join('')}</div>`;
      } else {
        html += '<p class="empty-text">无分镜列表</p>';
      }
      html += '</div></div>';
      return html;
    },
    formatImagePromptsResult(result) {
      if (!result || !Array.isArray(result.keyframePromptList)) return '<p class="empty-text">无关键帧提示词数据</p>';
      const list = result.keyframePromptList;
      let html = `<div class="keyframe-prompts-container"><div class="keyframe-section-header"><div><div class="keyframe-section-title">🖼️ 关键帧提示词</div><div class="keyframe-section-subtitle">每个分镜包含起始帧和结束帧，用于后续首尾帧图片生成</div></div><div class="keyframe-count">${list.length} 组关键帧</div></div><div class="keyframe-list">`;
      list.forEach((item, idx) => {
        const shotId = item.shot_id || idx + 1;
        const startFramePrompt = item.startFramePrompt || '';
        const endFramePrompt = item.endFramePrompt || '';
        html += `<div class="keyframe-card output-item-box" data-step="3" data-index="${idx}">
          <div class="keyframe-card-header"><div><div class="keyframe-title">分镜 ${shotId}</div><div class="keyframe-subtitle">首尾帧提示词</div></div><div class="item-actions"><button class="regenerate-btn" onclick="regenerateSingleOutput(3, ${idx})">🔄 重新生成</button><button class="edit-btn" onclick="enterSingleEdit(3, ${idx})">✏️ 编辑</button></div></div>
          <div class="keyframe-pair"><div class="frame-prompt-card start-frame-card"><div class="frame-prompt-title"><span class="frame-tag">START</span><strong>起始帧</strong></div><div class="frame-prompt-text" id="singleText_3_${idx}_start">${escapeHtml(startFramePrompt)}</div></div><div class="frame-prompt-card end-frame-card"><div class="frame-prompt-title"><span class="frame-tag">END</span><strong>结束帧</strong></div><div class="frame-prompt-text" id="singleText_3_${idx}_end">${escapeHtml(endFramePrompt)}</div></div></div></div>`;
      });
      html += '</div></div>';
      return html;
    },
    formatImagesResult(result) {
      const keyframeImageList = result.keyframeImageList;
      const keyframePromptList = result.keyframePromptList || this.stepRawData[3]?.keyframePromptList || [];
      if (!Array.isArray(keyframeImageList)) return '无图片数据';
      let html = '<div class="media-grid">';
      keyframeImageList.forEach((item, idx) => {
        const promptItem = keyframePromptList[idx] || {};
        const shotId = item.shot_id || idx + 1;
        html += `
          <div class="media-item output-item-box" data-step="4" data-index="${idx}">
            <div class="item-box-header"><div class="prompt-number">镜头 ${shotId} 首帧</div><div class="item-actions"><button class="regenerate-btn" onclick="regenerateSingleFrameImage(${idx}, 'start')">🔄 重生首帧</button></div></div>
            <img src="${item.startImageUrl}" alt="镜头${shotId}首帧">
            <div class="media-caption" onclick="showImagePrompt(${idx}, '${escapeHtml(promptItem.startFramePrompt || '')}')">查看首帧提示词</div>
          </div>
          <div class="media-item output-item-box" data-step="4" data-index="${idx}">
            <div class="item-box-header"><div class="prompt-number">镜头 ${shotId} 尾帧</div><div class="item-actions"><button class="regenerate-btn" onclick="regenerateSingleFrameImage(${idx}, 'end')">🔄 重生尾帧</button></div></div>
            <img src="${item.endImageUrl}" alt="镜头${shotId}尾帧">
            <div class="media-caption" onclick="showImagePrompt(${idx}, '${escapeHtml(promptItem.endFramePrompt || '')}')">查看尾帧提示词</div>
          </div>`;
      });
      html += '</div>';
      return html;
    },
    formatVideoPromptsResult(result) {
      const list = result.videoPromptList;
      if (!Array.isArray(list)) return '无视频提示词数据';
      let html = '<div class="prompts-grid">';
      list.forEach((item, idx) => {
        const shotId = typeof item === 'string' ? idx + 1 : item.shot_id || idx + 1;
        const prompt = typeof item === 'string' ? item : item.videoPrompt;
        html += `<div class="prompt-box output-item-box" data-step="5" data-index="${idx}"><div class="item-box-header"><div class="prompt-number">镜头 ${shotId} 视频提示词</div><div class="item-actions"><button class="regenerate-btn" onclick="regenerateSingleOutput(5, ${idx})">🔄 重新生成</button><button class="edit-btn" onclick="enterSingleEdit(5, ${idx})">✏️ 编辑</button></div></div><div class="prompt-text" id="singleText_5_${idx}">${escapeHtml(prompt || '')}</div></div>`;
      });
      html += '</div>';
      return html;
    },
    formatVideosResult(result) {
      const videoUrls = result.videoUrls;
      const videoPromptList = result.videoPromptList || [];
      const keyframeImageList = result.keyframeImageList || [];
      if (!Array.isArray(videoUrls)) return '无视频数据';
      let html = '<div class="media-grid">';
      videoUrls.forEach((item, idx) => {
        if (!item) return;
        const videoUrl = typeof item === 'string' ? item : item.videoUrl;
        const shotId = typeof item === 'string' ? idx + 1 : item.shot_id || idx + 1;
        const promptItem = videoPromptList[idx];
        const prompt = typeof promptItem === 'string' ? promptItem : promptItem?.videoPrompt || '';
        const imageItem = keyframeImageList[idx] || {};
        const firstFrame = imageItem.startImageUrl || '';
        const lastFrame = imageItem.endImageUrl || '';
        html += `<div class="media-item output-item-box" data-step="6" data-index="${idx}"><div class="item-box-header"><div class="prompt-number">镜头 ${shotId} 视频</div><div class="item-actions"><button class="regenerate-btn" onclick="regenerateSingleOutput(6, ${idx})">🔄 重新生成</button></div></div><video src="${videoUrl}" controls></video><div class="media-caption" onclick="showVideoInfo(${idx}, '${escapeHtml(prompt)}', '${firstFrame}', '${lastFrame}')">查看视频提示词与参考图</div></div>`;
      });
      html += '</div>';
      return html;
    },
    formatVideoEditingResult() {
      return '';
    },
    getEditableText(step, rawData) {
      switch (Number(step)) {
        case 1: return JSON.stringify(rawData.storyResult || rawData, null, 2);
        case 2: return JSON.stringify(rawData.shotScript || rawData, null, 2);
        case 3: return JSON.stringify(rawData.keyframePromptList || [], null, 2);
        case 5: return JSON.stringify(rawData.videoPromptList || [], null, 2);
        default: return JSON.stringify(rawData, null, 2);
      }
    },
    enterEditMode() {
      this.isEditing = true;
    },
    cancelEdit() {
      this.isEditing = false;
    },
    async saveEdit(step) {
      const textarea = document.getElementById('editTextarea');
      if (!textarea) return;
      const newContent = textarea.value;
      const stepNum = Number(step);
      try {
        let updatedData = null;
        switch (stepNum) {
          case 1: updatedData = { storyResult: JSON.parse(newContent) }; break;
          case 2: updatedData = { shotScript: JSON.parse(newContent) }; break;
          case 3: updatedData = { keyframePromptList: JSON.parse(newContent) }; break;
          case 5: updatedData = { videoPromptList: JSON.parse(newContent) }; break;
          default: throw new Error('该步骤不支持编辑');
        }
        this.stepRawData[stepNum] = updatedData;
        this.stepOutputs[stepNum] = this.formatStepResult(stepNum, updatedData);
        await this.updateStepCache(stepNum, updatedData);
        this.isEditing = false;
        this.renderStepContent(stepNum);
        this.addLog('✅ 保存成功！内容已更新到缓存', 'success');
      } catch (error) {
        console.error(error);
        alert('保存失败: ' + error.message);
      }
    },
    async updateStepCache(step, data) {
      const taskId = await this.getCurrentTaskId();
      const result = await this.fetchJson(`${API_BASE}/task/${taskId}/step/${Number(step)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data })
      });
      if (!result.success) throw new Error(result.error || '更新失败');
    },
    async loadTasksList() {
      try {
        const data = await this.fetchJson(`${API_BASE}/tasks`);
        if (!data.success) return;
        this.tasks = data.tasks || [];
      } catch (error) {
        console.error('加载任务列表失败:', error);
      }
    },
    async loadLatestTaskCache() {
      try {
        const data = await this.fetchJson(`${API_BASE}/tasks`);
        if (!data.success || !Array.isArray(data.tasks) || data.tasks.length === 0) return;
        const latestTask = [...data.tasks].sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
        this.currentTaskId = latestTask.taskId;
        window.currentTaskId = this.currentTaskId;
        const taskData = await this.fetchJson(`${API_BASE}/task/${latestTask.taskId}`);
        if (!taskData.success) return;
        const task = taskData.task;
        const completedSteps = Object.keys(task.steps || {}).map(Number).filter(n => !Number.isNaN(n));
        if (completedSteps.length === 0) return;
        this.showProgressSection = true;
        this.stepOutputs = {};
        this.stepRawData = {};
        let firstVisibleStep = null;
        completedSteps.sort((a, b) => a - b).forEach(step => {
          const stepInfo = task.steps[step];
          if (!stepInfo || !stepInfo.data) return;
          const stepData = stepInfo.data;
          let result = null;
          switch (step) {
            case 1: if (stepData.storyResult) result = { storyResult: stepData.storyResult }; break;
            case 2: if (stepData.shotScript) result = { shotScript: stepData.shotScript }; break;
            case 3: if (stepData.keyframePromptList) result = { keyframePromptList: stepData.keyframePromptList }; break;
            case 4: if (stepData.keyframeImageList) result = { keyframeImageList: stepData.keyframeImageList, keyframePromptList: task.steps[3]?.data?.keyframePromptList || [] }; break;
            case 5: if (stepData.videoPromptList) result = { videoPromptList: stepData.videoPromptList }; break;
            case 6: if (stepData.videoUrls) result = { videoUrls: stepData.videoUrls, videoPromptList: task.steps[5]?.data?.videoPromptList || [], keyframeImageList: task.steps[4]?.data?.keyframeImageList || [] }; break;
          }
          if (result) {
            this.addStepOutput(step, `✅ ${STEP_LABELS[step]}（从缓存加载）`, result, false);
            if (firstVisibleStep === null) firstVisibleStep = step;
          }
        });
        if (firstVisibleStep !== null) this.selectStepCard(firstVisibleStep);
      } catch (error) {
        console.error('加载最新任务缓存失败:', error);
      }
    },
    resetStepOutputs() {
      this.stepOutputs = {};
      this.stepRawData = {};
      this.currentSelectedStep = null;
      this.isEditing = false;
    },
    clearAllLogs() {
      this.logs = [];
    },
    async startGenerate() {
      const { role1, role2, scene, style, bgm } = this.form;
      if (!role1 || !role2 || !scene || !style) {
        alert('请填写所有字段！');
        return;
      }
      this.isGenerating = true;
      this.showProgressSection = true;
      this.showResultSection = false;
      this.clearAllLogs();
      this.resetStepOutputs();
      try {
        const params = new URLSearchParams({ role1, role2, scene, style, bgmKeyword: bgm });
        this.eventSource?.close();
        this.eventSource = new EventSource(`${API_BASE}/generate-full-video-stream?${params}`);
        this.eventSource.onmessage = (event) => {
          const data = JSON.parse(event.data);
          if (data.step && data.result === null && this.stepOutputs[data.step] === undefined) {
            this.stepOutputs[data.step] = null;
            this.updateStepCards();
            this.selectStepCard(data.step);
          }
          if (data.step && String(data.message || '').includes('✅') && data.result) {
            this.addStepOutput(data.step, data.message, data.result, true);
          }
          if (data.result?.waitingForConfirmation) {
            this.currentTaskId = data.result.taskId;
            window.currentTaskId = this.currentTaskId;
            this.pendingConfirmation = {
              taskId: data.result.taskId,
              currentStep: data.step,
              nextStep: data.result.nextStep
            };
            window.pendingConfirmation = this.pendingConfirmation;
            this.loadTasksList();
            this.addLog(data.message, 'warning');
            return;
          }
          this.addLog(data.message, 'info');
          if (data.step === 'complete') {
            this.eventSource?.close();
            this.eventSource = null;
            this.showResultSection = true;
            if (data.result?.finalVideoUrl) {
              this.stepRawData[6] = { ...(this.stepRawData[6] || {}), finalVideoUrl: data.result.finalVideoUrl };
            }
            this.loadTasksList();
            this.isGenerating = false;
          } else if (data.step === 'error') {
            this.eventSource?.close();
            this.eventSource = null;
            this.isGenerating = false;
            alert('执行失败：' + data.message);
          }
        };
        this.eventSource.onerror = () => {
          this.eventSource?.close();
          this.eventSource = null;
          this.isGenerating = false;
          this.addLog('❌ 连接错误', 'error');
          alert('连接失败，请重试');
        };
      } catch (error) {
        this.isGenerating = false;
        this.addLog(`❌ 错误：${error.message}`, 'error');
        alert('执行失败：' + error.message);
      }
    },
    async continueFromStep(taskId, startStep) {
      const { role1, role2, scene, style, bgm } = this.form;
      if (!role1 || !role2 || !scene || !style) {
        alert('请填写所有字段！');
        return;
      }
      this.showProgressSection = true;
      this.showResultSection = false;
      this.eventSource?.close();
      this.eventSource = null;
      try {
        const params = new URLSearchParams({ role1, role2, scene, style, bgmKeyword: bgm, taskId, startStep });
        this.eventSource = new EventSource(`${API_BASE}/generate-full-video-stream?${params}`);
        this.eventSource.onmessage = (event) => {
          const data = JSON.parse(event.data);
          if (typeof data.percentage === 'number') this.progressBar = data.percentage;
          if (data.step && data.result === null && this.stepOutputs[data.step] === undefined) {
            this.stepOutputs[data.step] = null;
            this.updateStepCards();
            this.selectStepCard(data.step);
          }
          if (data.step && String(data.message || '').includes('✅') && data.result) {
            this.addStepOutput(data.step, data.message, data.result, true);
          }
          if (data.result?.waitingForConfirmation) {
            this.currentTaskId = data.result.taskId;
            window.currentTaskId = this.currentTaskId;
            this.pendingConfirmation = {
              taskId: data.result.taskId,
              currentStep: data.step,
              nextStep: data.result.nextStep
            };
            window.pendingConfirmation = this.pendingConfirmation;
            this.loadTasksList();
            this.addLog(data.message, 'warning');
            return;
          }
          this.addLog(data.message, 'info');
          if (data.step === 'complete') {
            this.eventSource?.close();
            this.eventSource = null;
            this.showResultSection = true;
            if (data.result?.finalVideoUrl) {
              this.stepRawData[6] = { ...(this.stepRawData[6] || {}), finalVideoUrl: data.result.finalVideoUrl };
            }
            this.loadTasksList();
          } else if (data.step === 'error') {
            this.eventSource?.close();
            this.eventSource = null;
            alert('执行失败：' + data.message);
          }
        };
        this.eventSource.onerror = () => {
          this.eventSource?.close();
          this.eventSource = null;
          this.addLog('❌ 连接错误', 'error');
          alert('连接失败，请重试');
        };
      } catch (error) {
        this.addLog(`❌ 错误：${error.message}`, 'error');
        alert('执行失败：' + error.message);
      }
    },
    async handleContinueWithConfirmation(taskId, currentStep, nextStep) {
      try {
        const result = await this.fetchJson(`${API_BASE}/confirm-step`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ taskId, step: currentStep })
        });
        if (!result.success) throw new Error(result.error || '确认失败');
        this.pendingConfirmation = null;
        window.pendingConfirmation = null;
        this.loadTasksList();
      } catch (error) {
        console.error(error);
        alert('确认失败: ' + error.message);
      }
    },
    async deleteTask(taskId) {
      if (!confirm('确定要删除这个任务吗？')) return;
      try {
        const data = await this.fetchJson(`${API_BASE}/task/${taskId}`, { method: 'DELETE' });
        if (data.success) {
          alert('任务已删除');
          this.loadTasksList();
        } else {
          alert('删除失败: ' + data.error);
        }
      } catch (error) {
        console.error(error);
        alert('删除失败');
      }
    },
    async clearAllCache() {
      if (!confirm('确定要清空所有缓存吗？这将删除所有任务历史！')) return;
      try {
        const data = await this.fetchJson(`${API_BASE}/tasks`);
        if (data.success && data.tasks.length > 0) {
          for (const task of data.tasks) {
            await fetch(`${API_BASE}/task/${task.taskId}`, { method: 'DELETE' });
          }
        }
        this.resetStepOutputs();
        this.showProgressSection = false;
        this.showResultSection = false;
        this.loadTasksList();
        alert('所有缓存已清空');
      } catch (error) {
        console.error(error);
        alert('清空缓存失败');
      }
    },
    async regenerateStep(step) {
      if (!confirm(`确定要重新生成步骤${step}（${STEP_LABELS[step]}）吗？`)) return;
      try {
        const taskId = await this.getCurrentTaskId();
        const result = await this.fetchJson(`${API_BASE}/task/${taskId}/regenerate-step`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ step: Number(step) })
        });
        if (!result.success) throw new Error(result.error || '重新生成初始化失败');
        this.clearLocalStepsFrom(Number(step));
        await this.continueFromStep(taskId, Number(step));
      } catch (error) {
        console.error(error);
        alert('重新生成失败: ' + error.message);
      }
    },
    clearLocalStepsFrom(step) {
      Object.keys(this.stepOutputs).forEach(s => {
        if (Number(s) >= Number(step)) {
          delete this.stepOutputs[s];
          delete this.stepRawData[s];
        }
      });
      this.currentSelectedStep = step;
      this.stepOutputs[step] = null;
      this.updateStepCards();
      this.renderStepContent(step);
    },
    async regenerateSingleOutput(step, index) {
      const nameMap = { 3: '关键帧提示词', 4: '图片', 5: '视频提示词', 6: '视频' };
      if (!confirm(`确定要重新生成第 ${index + 1} 个${nameMap[step] || '内容'}吗？`)) return;
      try {
        const taskId = await this.getLatestTaskId();
        const result = await this.fetchJson(`${API_BASE}/task/${taskId}/single-regenerate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ step: Number(step), index })
        });
        if (!result.success) throw new Error(result.error || '单项重新生成失败');
        const newData = result.data;
        if (Number(step) === 3) {
          this.stepRawData[3].keyframePromptList[index] = newData;
          this.stepOutputs[3] = this.formatStepResult(3, this.stepRawData[3]);
        }
        if (Number(step) === 4) {
          this.stepRawData[4].imageUrls[index] = newData.imageUrl;
          this.stepOutputs[4] = this.formatStepResult(4, this.stepRawData[4]);
        }
        if (Number(step) === 5) {
          this.stepRawData[5].videoPromptList[index] = newData;
          this.stepOutputs[5] = this.formatStepResult(5, this.stepRawData[5]);
        }
        if (Number(step) === 6) {
          if (!this.stepRawData[6].videoUrls) this.stepRawData[6].videoUrls = [];
          this.stepRawData[6].videoUrls[index] = typeof this.stepRawData[6].videoUrls[index] === 'string'
            ? { shot_id: index + 1, videoUrl: newData.videoUrl }
            : { ...(this.stepRawData[6].videoUrls[index] || {}), videoUrl: newData.videoUrl };
          this.stepOutputs[6] = this.formatStepResult(6, this.stepRawData[6]);
        }
        this.renderStepContent(step);
        alert('✅ 单项重新生成完成');
      } catch (error) {
        console.error(error);
        alert('重新生成失败：' + error.message);
      }
    },
    async regenerateSingleFrameImage(index, frameType) {
      const ok = confirm(`确定要重新生成镜头 ${index + 1} 的${frameType === 'start' ? '首帧' : '尾帧'}图片吗？`);
      if (!ok) return;
      try {
        const taskId = await this.getCurrentTaskId();
        const result = await this.fetchJson(`${API_BASE}/task/${taskId}/single-regenerate-frame-image`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ index, frameType })
        });
        if (!result.success) throw new Error(result.error || '单帧图片重新生成失败');
        const rawData = this.stepRawData[4];
        if (!rawData || !Array.isArray(rawData.keyframeImageList)) throw new Error('前端找不到关键帧图片数据');
        if (frameType === 'start') rawData.keyframeImageList[index].startImageUrl = result.data.imageUrl;
        else rawData.keyframeImageList[index].endImageUrl = result.data.imageUrl;
        this.stepRawData[4] = rawData;
        this.stepOutputs[4] = this.formatStepResult(4, rawData);
        this.renderStepContent(4);
        alert('✅ 单帧图片重新生成完成');
      } catch (error) {
        console.error(error);
        alert('重新生成失败：' + error.message);
      }
    },
    async regenerateSingleImage(index) {
      alert('单个图片重新生成功能开发中，当前请使用步骤级别的重新生成');
    },
    async regenerateSingleVideo(index) {
      alert('单个视频重新生成功能开发中，当前请使用步骤级别的重新生成');
    },
    enterSingleEdit(step, index) {
      const stepNum = Number(step);
      const rawData = this.stepRawData[stepNum];
      if (!rawData) {
        alert('找不到当前步骤数据');
        return;
      }
      let value = '';
      if (stepNum === 3) {
        const item = rawData.keyframePromptList?.[index];
        if (!item) return alert('找不到关键帧提示词数据');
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
      textEl.outerHTML = `<div class="single-edit-area" id="singleEditWrap_${stepNum}_${index}"><textarea id="singleEditTextarea_${stepNum}_${index}" rows="10">${escapeHtmlForTextarea(value)}</textarea><div class="single-edit-actions"><button class="save-btn" onclick="saveSingleEdit(${stepNum}, ${index})">💾 保存</button><button class="cancel-btn" onclick="renderStepContent(${stepNum})">❌ 取消</button></div></div>`;
    },
    async saveSingleEdit(step, index) {
      const stepNum = Number(step);
      const textarea = document.getElementById(`singleEditTextarea_${stepNum}_${index}`);
      if (!textarea) return;
      const newValue = textarea.value.trim();
      if (!newValue) {
        alert('内容不能为空');
        return;
      }
      try {
        const rawData = this.stepRawData[stepNum];
        if (!rawData) throw new Error('找不到当前步骤数据');
        if (stepNum === 3) {
          let parsed;
          try { parsed = JSON.parse(newValue); } catch { throw new Error('步骤3现在是对象格式，请保持合法JSON，例如包含 startFramePrompt 和 endFramePrompt'); }
          if (!parsed.startFramePrompt || !parsed.endFramePrompt) throw new Error('关键帧提示词必须包含 startFramePrompt 和 endFramePrompt');
          rawData.keyframePromptList[index] = parsed;
        }
        if (stepNum === 5) {
          let parsed;
          try { parsed = JSON.parse(newValue); } catch { parsed = { shot_id: index + 1, videoPrompt: newValue }; }
          if (!parsed.videoPrompt) throw new Error('视频提示词必须包含 videoPrompt');
          rawData.videoPromptList[index] = parsed;
        }
        this.stepRawData[stepNum] = rawData;
        this.stepOutputs[stepNum] = this.formatStepResult(stepNum, rawData);
        await this.updateStepCache(stepNum, rawData);
        this.renderStepContent(stepNum);
        alert('✅ 单项内容已保存');
      } catch (error) {
        console.error(error);
        alert('保存失败：' + error.message);
      }
    },
    showImagePrompt(index, prompt) {
      this.currentModalSource = { type: 'imagePrompt', index, prompt };
      this.modal = {
        show: true,
        type: 'imagePrompt',
        index,
        prompt: prompt.replace(/\'/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>'),
        editPromptValue: '',
        isEditingPrompt: false,
        firstFrame: '',
        lastFrame: ''
      };
    },
    showVideoInfo(index, prompt, firstFrame, lastFrame) {
      this.currentModalSource = { type: 'videoInfo', index, prompt, firstFrame, lastFrame };
      this.modal = {
        show: true,
        type: 'videoInfo',
        index,
        prompt: prompt.replace(/\'/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>'),
        editPromptValue: '',
        isEditingPrompt: false,
        firstFrame,
        lastFrame
      };
    },
    closeModal() {
      this.modal.show = false;
      this.modal.isEditingPrompt = false;
      this.modal.editPromptValue = '';
      this.currentModalSource = null;
    },
    startEditModalPrompt() {
      this.modal.isEditingPrompt = true;
      this.modal.editPromptValue = this.modal.prompt;
    },
    cancelModalPromptEdit() {
      this.modal.isEditingPrompt = false;
      this.modal.editPromptValue = '';
    },
    async saveModalImagePromptEdit() {
      try {
        const newPrompt = (this.modal.editPromptValue || '').trim();
        if (!newPrompt) return alert('提示词不能为空');
        const rawData = this.stepRawData[3];
        if (!rawData || !rawData.imagePromptList) throw new Error('找不到关键帧提示词数据');
        rawData.imagePromptList[this.modal.index] = newPrompt;
        await this.updateStepCache(3, rawData);
        this.stepOutputs[3] = this.formatStepResult(3, rawData);
        if (this.currentSelectedStep === 3) this.renderStepContent(3);
        this.modal.prompt = newPrompt;
        this.cancelModalPromptEdit();
        alert('✅ 提示词已更新！');
      } catch (error) {
        console.error(error);
        alert('保存失败: ' + error.message);
      }
    },
    async saveModalVideoPromptEdit() {
      try {
        const newPrompt = (this.modal.editPromptValue || '').trim();
        if (!newPrompt) return alert('提示词不能为空');
        const rawData = this.stepRawData[6];
        if (!rawData || !rawData.videoPromptList) throw new Error('找不到视频提示词数据');
        rawData.videoPromptList[this.modal.index] = newPrompt;
        await this.updateStepCache(6, rawData);
        this.stepOutputs[6] = this.formatStepResult(6, rawData);
        if (this.currentSelectedStep === 6) this.renderStepContent(6);
        this.modal.prompt = newPrompt;
        this.cancelModalPromptEdit();
        alert('✅ 提示词已更新！');
      } catch (error) {
        console.error(error);
        alert('保存失败: ' + error.message);
      }
    }
  }
}).mount('#app');


<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>AI视频生成系统</title>
    <link rel="stylesheet" href="css/style.css">
</head>
<body>
    <div id="app">
        <div class="app-shell">

            <!-- ============ Sidebar ============ -->
            <aside class="sidebar">
                <section class="card brand-card">
                    <div class="brand-mark">
                        <div class="brand-logo">AI</div>
                        <div class="brand-copy">
                            <h1>AI视频生成系统</h1>
                            <p>让创意故事生动呈现</p>
                        </div>
                    </div>
                </section>

                <section class="card form-section">
                    <div class="section-header">
                        <div>
                            <h3>项目配置</h3>
                            <p class="section-desc">填写角色、场景与风格，一键启动完整视频生成流程</p>
                        </div>
                    </div>

                    <div class="input-group">
                        <label>角色1 <span>(role1)</span></label>
                        <input type="text" v-model="form.role1" placeholder="输入角色1">
                    </div>
                    <div class="input-group">
                        <label>角色2 <span>(role2)</span></label>
                        <input type="text" v-model="form.role2" placeholder="输入角色2">
                    </div>
                    <div class="input-group">
                        <label>场景 <span>(scene)</span></label>
                        <input type="text" v-model="form.scene" placeholder="输入场景">
                    </div>
                    <div class="input-group">
                        <label>风格 <span>(style)</span></label>
                        <input type="text" v-model="form.style" placeholder="输入风格">
                    </div>
                    <div class="input-group">
                        <label>BGM关键词</label>
                        <input type="text" v-model="form.bgm" placeholder="输入BGM关键词">
                    </div>

                    <button
                        class="primary-cta"
                        @click="startGenerate"
                        :disabled="isGenerating"
                        :style="isGenerating ? 'opacity:0.7;cursor:not-allowed;' : ''"
                    >
                        {{ isGenerating ? '生成��...' : '开始生成' }}
                    </button>
                </section>

                <section class="card tip-card">
                    <div class="section-header compact">
                        <h3>创作小贴士</h3>
                    </div>
                    <ul class="tip-list">
                        <li>填写越详细，AI生成结果越符合预期哟~</li>
                    </ul>
                </section>
            </aside>

            <!-- ============ Main Content ============ -->
            <main class="main-content">

                <!-- Progress Section -->
                <section class="card progress-section" v-show="showProgressSection">
                    <div class="section-header">
                        <div>
                            <h3>生成进度</h3>
                            <p class="section-desc">8 步完整工作流，实时查看当前执行状态</p>
                        </div>
                    </div>

                    <div class="progress-nodes">
                        <div
                            v-for="n in 8"
                            :key="n"
                            class="progress-node"
                            :class="stepStatuses[n]"
                        >
                            <div class="node-circle">{{ n }}</div>
                            <div class="node-label">{{ stepLabels[n] }}</div>
                        </div>
                    </div>

                    <!-- Step Output -->
                    <div class="step-output-section" v-show="stepCards.length > 0">
                        <div class="section-header compact">
                            <div>
                                <h4>当前步骤</h4>
                                <p class="section-desc">点击步骤卡片查看输出内容，支持重新生成与编辑</p>
                            </div>
                        </div>

                        <!-- Step Cards -->
                        <div class="step-output-cards">
                            <div
                                v-for="card in stepCards"
                                :key="card.step"
                                class="step-card"
                                :class="{ active: card.isActive }"
                                @click="selectStepCard(card.step)"
                            >
                                <div class="step-card-number">步骤 {{ card.step }}</div>
                                <div class="step-card-label">{{ card.label }}</div>
                            </div>
                        </div>

                        <!-- Step Output Content -->
                        <div class="step-output-content">
                            <!-- No step selected -->
                            <p v-if="currentSelectedStep === null" class="empty-state">等待步骤完成...</p>

                            <!-- Loading -->
                            <p v-else-if="currentStepContent === null" style="color:#007bff;font-weight:600;padding:20px 0;">
                                ⏳ 正在生成【{{ stepLabels[currentSelectedStep] }}】...
                            </p>

                            <!-- Has content -->
                            <template v-else-if="currentStepContent">
                                <div class="step-output-header">
                                    <div class="step-output-title">{{ stepLabels[currentSelectedStep] }}</div>
                                    <div class="step-output-actions" v-if="isEditableStep(currentSelectedStep) && currentStepRawData">
                                        <template v-if="!isEditing">
                                            <button class="regenerate-btn" @click="regenerateStep(currentSelectedStep)">
                                                🔄 全部重新生成
                                            </button>
                                            <button class="edit-btn" @click="enterEditMode">
                                                ✏️ 编辑
                                            </button>
                                        </template>
                                        <template v-else>
                                            <button class="save-btn" @click="saveEdit(currentSelectedStep)">💾 保存</button>
                                            <button class="cancel-btn" @click="cancelEdit">❌ 取消</button>
                                        </template>
                                    </div>
                                </div>
                                <div class="step-output-body">
                                    <textarea
                                        v-if="isEditing"
                                        id="editTextarea"
                                        rows="15"
                                        :value="editableText"
                                        style="width:100%;min-height:200px;padding:10px;border:1px solid #ddd;border-radius:4px;font-size:13px;line-height:1.6;resize:vertical;"
                                    ></textarea>
                                    <div v-else class="step-output-render" v-html="currentStepContent"></div>
                                </div>
                            </template>

                            <!-- No content -->
                            <p v-else style="color:#999;text-align:center;padding:20px 0;">暂无输出内容</p>
                        </div>
                    </div>
                </section>

                <!-- Result Section -->
                <section class="card result-section" v-show="showResultSection">
                    <div class="section-header">
                        <div>
                            <h3>生成结果</h3>
                            <p class="section-desc">可直接预览最终视频并下载到本地</p>
                        </div>
                    </div>
                    <div class="result-media">
                        <video :src="finalVideoUrl" controls></video>
                    </div>
                    <a :href="downloadUrl" download class="download-link">下载视频</a>
                </section>

                <!-- Bottom Grid -->
                <section class="bottom-grid">

                    <!-- Task History -->
                    <section class="card task-history-section">
                        <div class="section-header task-header">
                            <div>
                                <h3>任务历史</h3>
                                <p class="section-desc">查看、继续或清理已有任务缓存</p>
                            </div>
                            <div class="section-actions">
                                <button class="secondary-btn" @click="loadTasksList">刷新任务列表</button>
                                <button class="danger-btn" @click="clearAllCache">清空所有缓存</button>
                            </div>
                        </div>
                        <div class="tasks-list">
                            <p v-if="tasks.length === 0" style="color:#999;text-align:center;padding:20px 0;">暂无任务历史</p>
                            <div v-else class="tasks-grid">
                                <div
                                    v-for="task in tasks"
                                    :key="task.taskId"
                                    class="task-card"
                                    :class="{ 'task-card-pending': isPendingTask(task) }"
                                >
                                    <div class="task-thumb">
                                        <div class="task-thumb-gradient"></div>
                                        <div class="task-thumb-text">步骤 {{ getMaxStep(task) }}/8</div>
                                    </div>
                                    <div class="task-card-body">
                                        <div class="task-card-title-row">
                                            <div>
                                                <div class="task-card-title">{{ task.inputs.role1 }} × {{ task.inputs.role2 }}</div>
                                                <div class="task-card-subtitle">{{ task.inputs.scene }} · {{ task.inputs.style }}</div>
                                            </div>
                                            <div class="task-badge">步骤 {{ getMaxStep(task) }}</div>
                                        </div>
                                        <div class="task-meta">
                                            <span>已完成: {{ task.completedSteps.join(', ') }}</span>
                                            <span>创建: {{ formatDate(task.createdAt) }}</span>
                                            <span>更新: {{ formatDate(task.updatedAt) }}</span>
                                        </div>
                                        <div class="task-warning" v-if="isPendingTask(task)">
                                            ⚠️ 步骤 {{ pendingConfirmation.currentStep }}（{{ stepLabels[pendingConfirmation.currentStep] }}）已完成，请核对内容后继续
                                        </div>
                                        <div class="task-actions">
                                            <button
                                                v-if="isPendingTask(task)"
                                                class="primary-btn pending-btn"
                                                @click="handleContinueWithConfirmation(task.taskId, pendingConfirmation.currentStep, pendingConfirmation.nextStep)"
                                            >
                                                ⏸️ 核对完成，继续生成({{ pendingConfirmation.nextStep }})
                                            </button>
                                            <button
                                                v-else-if="getMaxStep(task) < 8"
                                                class="primary-btn"
                                                @click="continueFromStep(task.taskId, getMaxStep(task) + 1)"
                                            >
                                                ▶️ 继续下一步({{ getMaxStep(task) + 1 }})
                                            </button>
                                            <button v-else class="primary-btn" disabled>✅ 已完成</button>
                                            <button class="task-delete-btn" @click="deleteTask(task.taskId)">🗑️ 删除任务</button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </section>

                    <!-- Log Section -->
                    <section class="card log-section">
                        <div class="section-header">
                            <div>
                                <h3>输出日志</h3>
                                <p class="section-desc">实时查看任务执行与接口返回信息</p>
                            </div>
                        </div>
                        <div class="terminal-log" ref="logContainer">
                            <div v-for="(entry, i) in logs" :key="i" class="log-entry">
                                <span class="log-timestamp">{{ entry.time }}</span>
                                <span :class="'log-message-' + entry.type">{{ entry.message }}</span>
                            </div>
                        </div>
                    </section>

                </section>
            </main>
        </div>

        <!-- ============ Modal Overlay ============ -->
        <div class="modal-overlay" v-if="modal.show" @click.self="closeModal">

            <!-- Image Prompt Modal -->
            <div class="modal-content" v-if="modal.type === 'imagePrompt'">
                <div class="modal-header">
                    <h3>图片 {{ modal.index + 1 }} - 提示词</h3>
                    <div class="modal-header-actions">
                        <button class="regenerate-btn" @click="regenerateSingleImage(modal.index)">🔄 重新生成</button>
                        <template v-if="!modal.isEditingPrompt">
                            <button class="edit-btn" @click="startEditModalPrompt">✏️ 编辑</button>
                        </template>
                        <template v-else>
                            <button class="save-btn" @click="saveModalImagePromptEdit">💾 保存</button>
                            <button class="cancel-btn" @click="cancelModalPromptEdit">❌ 取消</button>
                        </template>
                        <button class="modal-close" @click="closeModal">×</button>
                    </div>
                </div>
                <div class="modal-body">
                    <div class="modal-section">
                        <h4>提示词</h4>
                        <p v-if="!modal.isEditingPrompt" style="white-space:pre-wrap;word-break:break-word;">{{ modal.prompt }}</p>
                        <textarea
                            v-else
                            v-model="modal.editPromptValue"
                            rows="8"
                            style="width:100%;padding:8px;border:1px solid #ddd;border-radius:4px;resize:vertical;"
                        ></textarea>
                    </div>
                </div>
            </div>

            <!-- Video Info Modal -->
            <div class="modal-content modal-large" v-else-if="modal.type === 'videoInfo'">
                <div class="modal-header">
                    <h3>视频 {{ modal.index + 1 }} - 详细信息</h3>
                    <div class="modal-header-actions">
                        <button class="regenerate-btn" @click="regenerateSingleVideo(modal.index)">🔄 单个重新生成</button>
                        <template v-if="!modal.isEditingPrompt">
                            <button class="edit-btn" @click="startEditModalPrompt">✏️ 编辑</button>
                        </template>
                        <template v-else>
                            <button class="save-btn" @click="saveModalVideoPromptEdit">💾 保存</button>
                            <button class="cancel-btn" @click="cancelModalPromptEdit">❌ 取消</button>
                        </template>
                        <button class="modal-close" @click="closeModal">×</button>
                    </div>
                </div>
                <div class="modal-body">
                    <div class="modal-section">
                        <h4>视频提示词</h4>
                        <p v-if="!modal.isEditingPrompt" style="white-space:pre-wrap;word-break:break-word;">{{ modal.prompt }}</p>
                        <textarea
                            v-else
                            v-model="modal.editPromptValue"
                            rows="8"
                            style="width:100%;padding:8px;border:1px solid #ddd;border-radius:4px;resize:vertical;"
                        ></textarea>
                    </div>
                    <div class="modal-section">
                        <h4>参考图</h4>
                        <div class="reference-images">
                            <div class="reference-image-item">
                                <img :src="modal.firstFrame" alt="首帧">
                                <p>首帧</p>
                            </div>
                            <div class="reference-image-item">
                                <img :src="modal.lastFrame" alt="尾帧">
                                <p>尾帧</p>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

        </div>
    </div>

    <script src="https://unpkg.com/vue@3/dist/vue.global.prod.js"></script>
    <script src="js/main.js"></script>
</body>
</html>
