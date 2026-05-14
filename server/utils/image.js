const axios = require('axios');
const http = require('http');
const https = require('https');
const FormData = require('form-data');
const { IMAGE_API } = require('../config');
const { loadPrompt, safeJsonParse, stringifyForPrompt, assertNoUnreplacedPlaceholders } = require('./common');

// ==============================
// 配置 axios HTTP Agent 来管理连接池
// 解决连接不释放导致的"连接失败"问题
// ==============================
const httpAgent = new http.Agent({
    keepAlive: true,
    keepAliveMsecs: 30000,
    maxSockets: 50,
    maxFreeSockets: 10,
    timeout: 60000
});

const httpsAgent = new https.Agent({
    keepAlive: true,
    keepAliveMsecs: 30000,
    maxSockets: 50,
    maxFreeSockets: 10,
    timeout: 60000
});

// 创建配置好的 axios 实例
const axiosInstance = axios.create({
    httpAgent: httpAgent,
    httpsAgent: httpsAgent,
    timeout: 180000
});

// 图片生成的提示词变量替换函数
function buildFramePrompt({
    i,
    currentFrame,
    previousFrame,
    previousImage,
    globalPrompt,
    frame1Template,
    frameNTemplate
}) {
    if (i === 0) {
        return frame1Template
            .replaceAll('{{keyframe_global_prompt}}', globalPrompt)
            .replaceAll('{{current_keyframe}}', stringifyForPrompt(currentFrame))
            .replaceAll('{{current_keyframe_prompt}}', currentFrame.prompt || '')
            .replaceAll('{{current_keyframe_visual_state}}', currentFrame.visual_state || '')
            .replaceAll('{{current_keyframe_continuity_lock}}', currentFrame.continuity_lock || '')
            .replaceAll('{{current_keyframe_transition_note}}', currentFrame.frame_transition_note || '');
    }

    return frameNTemplate
        .replaceAll('{{keyframe_global_prompt}}', globalPrompt)
        .replaceAll('{{previous_keyframe}}', stringifyForPrompt(previousFrame))
        .replaceAll('{{previous_keyframe_visual_state}}', previousFrame?.visual_state || '')
        .replaceAll('{{previous_image_url}}', previousImage?.imageUrl || '')
        .replaceAll('{{current_keyframe}}', stringifyForPrompt(currentFrame))
        .replaceAll('{{current_keyframe_prompt}}', currentFrame.prompt || '')
        .replaceAll('{{current_keyframe_visual_state}}', currentFrame.visual_state || '')
        .replaceAll('{{current_keyframe_continuity_lock}}', currentFrame.continuity_lock || '')
        .replaceAll('{{current_keyframe_transition_note}}', currentFrame.frame_transition_note || '');
}


//生成第一张frame_1图片（文生图）+生成frame_N（图生图）的统一接口，带重试机制
async function generateImageByGenerations(prompt, referenceImage = null) {
    if (!IMAGE_API.URL) {
        throw new Error('IMAGE_API.URL 未配置，请检查 config.js 或 .env');
    }

    const body = {
        model: IMAGE_API.MODEL,
        prompt: prompt || '',
        size: IMAGE_API.SIZE || '16:9',
        n: 1,
        response_format: 'url'
    };

    if (referenceImage) {
        body.image = referenceImage;
    }

    console.log('🧪 生图请求 URL:', IMAGE_API.URL);
    console.log('🧪 生图模式:', referenceImage ? '图生图' : '文生图');
    console.log('🧪 生图 size:', body.size);

    if (referenceImage) {
        console.log('🖼️ 参考图:', String(referenceImage).substring(0, 120) + '...');
    }

    const res = await axiosInstance.post(IMAGE_API.URL, body, {
        headers: {
            Authorization: `Bearer ${IMAGE_API.KEY}`,
            'Content-Type': 'application/json'
        }
    });

    const imageUrl = res.data?.data?.[0]?.url;

    if (!imageUrl) {
        console.error('📋 生图响应:', JSON.stringify(res.data).substring(0, 500));
        throw new Error('生图 API 响应中缺少 data[0].url');
    }

    return {
        imageUrl,
        size: res.data?.data?.[0]?.size || ''
    };
}

// ==============================
// 新函数 - 生成单张关键帧图片（带重试机制）
// 功能：为单个关键帧生成图片
// 说明：
// - referenceImage 为 null：文生图
// - referenceImage 有值：图生图
// ==============================
async function generateSingleKeyframeImageWithRetry({
    prompt,
    referenceImage,
    frame,
    index,
    total,
    maxRetries = 3,
    retryDelay = 2000
}) {
    let retryCount = 0;

    while (retryCount < maxRetries) {
        try {
            console.log(`🔄 [关键帧图片 ${index + 1}/${total}] 尝试 ${retryCount + 1}/${maxRetries}`);
            console.log('📌 frame_id:', frame.frame_id);

            if (referenceImage) {
                console.log('🖼️ 使用参考图生成:', String(referenceImage).substring(0, 100) + '...');
            } else {
                console.log('🖼️ 无参考图，生成第一张关键帧');
            }

            const imageResult = await generateImageByGenerations(prompt, referenceImage);

            if (!imageResult || !imageResult.imageUrl) {
                throw new Error('图片生成结果缺少 imageUrl');
            }

            console.log('✅ 关键帧图片生成成功');
            console.log('🔗 图片URL:', imageResult.imageUrl);
            console.log('');

            return {
                frame_id: frame.frame_id,
                frame_role: frame.frame_role,
                related_shot: frame.related_shot,
                imageUrl: imageResult.imageUrl,
                size: imageResult.size || '',
                prompt
            };
        } catch (error) {
            retryCount++;

            console.error(`❌ [关键帧图片 ${index + 1}/${total}] 第 ${retryCount} 次尝试失败`);
            console.error('📋 错误状态码:', error.response?.status);
            console.error('📋 错误信息:', error.message);
            console.error(
                '📋 错误响应:',
                error.response?.data
                    ? JSON.stringify(error.response.data).substring(0, 500)
                    : '无'
            );

            if (retryCount < maxRetries) {
                console.log(`⏳ 等待 ${retryDelay / 1000} 秒后重试...\n`);
                await new Promise(resolve => setTimeout(resolve, retryDelay));
            } else {
                throw new Error(
                    `关键帧图片生成失败 frame_id=${frame.frame_id}: ${error.response?.status || error.message}`
                );
            }
        }
    }
}



// ==============================
// 新函数-生成连续关键帧图片链（顺序生成，支持参考上一帧）
// 功能：根据 keyframeChain.keyframes 生成 frame_1 ~ frame_N 图片
// 说明：
// - frame_1 使用 image_frame1.md，不带参考图
// - frame_N 使用 image_frameN.md，并把上一张真实图片作为参考图
// - 必须顺序执行，不能 Promise.all 并行
// ==============================
exports.generateKeyframeImages = async (keyframeChain, options = {}) => {
    console.log('\n🎨 [generateKeyframeImages] 开始生成连续关键帧图片链');

    const keyframes = keyframeChain?.keyframes || [];
    const globalPrompt = keyframeChain?.keyframe_global_prompt || '';

    if (!Array.isArray(keyframes) || keyframes.length === 0) {
        throw new Error('generateKeyframeImages 缺少 keyframes 数组');
    }

    const cachedFrameImages = Array.isArray(options.cachedFrameImages)
        ? options.cachedFrameImages
        : [];

    const onItemSuccess = typeof options.onItemSuccess === 'function'
        ? options.onItemSuccess
        : null;

    const frame1Template = await loadPrompt('image_frame1.md');
    const frameNTemplate = await loadPrompt('image_frameN.md');

    const total = keyframes.length;
    const frameImages = new Array(total).fill(null);

    // ==============================
    // 1. 恢复缓存
    // ==============================
    for (let i = 0; i < total; i++) {
        const currentFrame = keyframes[i];
        const frameId = Number(currentFrame.frame_id);

        // 优先根据 frame_id 匹配缓存
        const cachedByFrameId = cachedFrameImages.find(item => {
            return item && Number(item.frame_id) === frameId && item.imageUrl;
        });

        // 兼容旧缓存：如果没有 frame_id 匹配，就按下标取
        const cachedByIndex = cachedFrameImages[i];

        const cached = cachedByFrameId || (
            cachedByIndex && cachedByIndex.imageUrl ? cachedByIndex : null
        );

        if (cached?.imageUrl) {
            frameImages[i] = {
                ...cached,
                frame_id: currentFrame.frame_id,
                frame_role: currentFrame.frame_role,
                related_shot: currentFrame.related_shot
            };
        }
    }

    const cachedCount = frameImages.filter(Boolean).length;
    console.log(`📦 已从缓存恢复关键帧图片: ${cachedCount}/${total}`);

    if (cachedCount === total) {
        console.log('✅ 所有关键帧图片均已缓存，无需重新生成');
        return frameImages;
    }

    // ==============================
    // 2. 顺序补齐缺失图片
    // ==============================
    for (let i = 0; i < total; i++) {
        const currentFrame = keyframes[i];

        if (frameImages[i]?.imageUrl) {
            console.log(`⏭️ frame_${currentFrame.frame_id} 已缓存，跳过`);
            continue;
        }

        console.log(`\n🖼️ [关键帧 ${i + 1}/${total}] frame_${currentFrame.frame_id} 缺失，开始生成...`);

        const previousFrame = i > 0 ? keyframes[i - 1] : null;
        const previousImage = i > 0 ? frameImages[i - 1] : null;

        if (i > 0 && !previousImage?.imageUrl) {
            throw new Error(
                `无法生成 frame_${currentFrame.frame_id}：上一帧 frame_${previousFrame?.frame_id} 图片不存在`
            );
        }

        const prompt = buildFramePrompt({
            i,
            currentFrame,
            previousFrame,
            previousImage,
            globalPrompt,
            frame1Template,
            frameNTemplate
        });

        assertNoUnreplacedPlaceholders(prompt, `image_frame_${currentFrame.frame_id}`);

        const referenceImage = i === 0
            ? null
            : previousImage.imageUrl;

        const imageItem = await generateSingleKeyframeImageWithRetry({
            prompt,
            referenceImage,
            frame: currentFrame,
            index: i,
            total
        });

        frameImages[i] = imageItem;

        if (onItemSuccess) {
            await onItemSuccess(imageItem, i, [...frameImages]);
        }

        const currentCount = frameImages.filter(Boolean).length;
        console.log(`💾 关键帧图片进度: ${currentCount}/${total}`);
    }

    // ==============================
    // 3. 最终完整性检查
    // ==============================
    const missingIndexes = frameImages
        .map((item, index) => item?.imageUrl ? null : index)
        .filter(index => index !== null);

    if (missingIndexes.length > 0) {
        throw new Error(
            `关键帧图片未全部生成完成，缺失下标: ${missingIndexes.join(', ')}`
        );
    }

    console.log('✅ 连续关键帧图片链全部生成完成');
    return frameImages;
}









//-----------------------------旧函数逻辑-----------------------------

//生成第一张frame_1图片（文生图）
async function generateTextImage(prompt) {
    console.log('🧪 文生图请求 URL:', IMAGE_API.URL);
    const res = await axiosInstance.post(IMAGE_API.URL, {
        model: IMAGE_API.MODEL,
        prompt,
        size: '2k',
        n: 1,
        response_format: 'url'
    }, {
        headers: {
            Authorization: `Bearer ${IMAGE_API.KEY}`
        }
    });

    const imageUrl = res.data?.data?.[0]?.url;

    if (!imageUrl) {
        console.error('📋 文生图响应:', JSON.stringify(res.data).substring(0, 500));
        throw new Error('文生图 API 响应中缺少图片 URL');
    }

    return imageUrl;
}

//生成frame_N（图生图）
async function generateImageEdit(prompt, referenceImage) {
    if (!referenceImage) {
        throw new Error('generateImageEdit 缺少 referenceImage');
    }

    const form = new FormData();
    form.append('model', IMAGE_API.MODEL);
    form.append('image', referenceImage);
    form.append('size', '2k');
    form.append('n', '1');
    form.append('prompt', prompt || '');

    const res = await axiosInstance.post(IMAGE_API.URL, form, {
        headers: {
            ...form.getHeaders(),
            Authorization: `Bearer ${IMAGE_API.KEY}`
        }
    });
    console.log("图生图响应内容：", JSON.stringify(res.data));
    const imageUrl = res.data?.data?.[0]?.url;

    if (!imageUrl) {
        console.error('📋 图生图响应:', JSON.stringify(res.data).substring(0, 500));
        throw new Error('图生图 API 响应中缺少图片 URL');
    }

    return imageUrl;
}


// ==============================
// 旧函数-生成单张图片
// ==============================
exports.generateImageFromPrompt = async (prompt) => {
    try {
        if (!prompt || !String(prompt).trim()) {
            throw new Error('关键帧提示词不能为空');
        }

        const res = await axiosInstance.post(IMAGE_API.URL, {
            model: IMAGE_API.MODEL,
            prompt,
            size: '1024x1024',
            response_format: 'url'
        }, {
            headers: { Authorization: `Bearer ${IMAGE_API.KEY}` }
        });

        const imageUrl = res.data?.data?.[0]?.url;
        if (!imageUrl) {
            throw new Error('API响应中缺少图片URL');
        }

        return { imageUrl };
    } catch (error) {
        console.error('❌ 单张图片生成失败:', error.message);
        throw error;
    }
};

// ==============================
// 旧函数-批量生成图片（并行，保持顺序）
// 功能：调用图片生成API，为每个提示词生成一张图片
// 输入：imagePromptList（关键帧提示词数组）, options（选项对象）
// 输出：imageUrls（图片对象数组，包含imageUrl字段）
// 说明：支持重试机制，最多重试3次；并行执行但返回结果顺序与输入一致；支持每张图生成后回调，便于增量缓存
// options.onItemSuccess: 每张图片成功后的回调函数 (item, pendingIndex) => void
// ==============================
exports.generateImages = async (imagePromptList, options = {}) => {
    try {
        console.log('\n🎨 开始批量生成图片');
        
        if (!imagePromptList || imagePromptList.length === 0) {
            throw new Error('关键帧提示词列表为空');
        }
        
        console.log('📊 提示词数量:', imagePromptList.length);
        console.log('');

        const imageUrls = new Array(imagePromptList.length);
        const maxRetries = 3; // 最多重试3次
        const retryDelay = 2000; // 重试延迟2秒
        const onItemSuccess = typeof options.onItemSuccess === 'function' ? options.onItemSuccess : null;

        const generateSingleImage = async (item, idx) => {
            console.log(`\n🖼️ [图片 ${idx + 1}/${imagePromptList.length}] 开始生成...`);
            console.log('📝 提示词:', item.substring(0, 100) + '...');
            console.log('');

            let retryCount = 0;

            while (retryCount < maxRetries) {
                try {
                    console.log(`🔄 [图片 ${idx + 1}/${imagePromptList.length}] [尝试 ${retryCount + 1}/${maxRetries}] 调用图片API...`);

                    const res = await axiosInstance.post(IMAGE_API.URL, {
                        model: IMAGE_API.MODEL,
                        prompt: item,
                        size: "1024x1024",
                        response_format: "url"
                    }, {
                        headers: { Authorization: `Bearer ${IMAGE_API.KEY}` }
                    });

                    if (!res.data || !res.data.data || !res.data.data[0]) {
                        throw new Error('API响应格式错误：缺少data字段');
                    }

                    const imageUrl = res.data.data[0].url;
                    if (!imageUrl) {
                        throw new Error('API响应中缺少图片URL');
                    }

                    console.log('✅ 图片生成成功');
                    console.log('🔗 图片URL:', imageUrl);
                    console.log('');

                    const imageItem = { imageUrl };
                    imageUrls[idx] = imageItem;

                    // 调用回调函数，传递正确的参数：item对象和当前索引
                    if (onItemSuccess) {
                        await onItemSuccess(imageItem, idx);
                    }

                    return imageItem;
                } catch (error) {
                    retryCount++;
                    console.error(`❌ [图片 ${idx + 1}/${imagePromptList.length}] 第 ${retryCount} 次尝试失败`);
                    console.error('📋 错误状态码:', error.response?.status);
                    console.error('📋 错误信息:', error.message);
                    console.error('');

                    if (retryCount < maxRetries) {
                        console.log(`⏳ [图片 ${idx + 1}/${imagePromptList.length}] 等待 ${retryDelay / 1000} 秒后重试...\n`);
                        await new Promise(resolve => setTimeout(resolve, retryDelay));
                    } else {
                        console.error(`❌ 第 ${idx + 1} 张图片生成失败，已达最大重试次数`);
                        console.error('');
                        throw new Error(`图片生成失败 (${error.response?.status || error.message}): ${item.substring(0, 50)}`);
                    }
                }
            }
        };

        await Promise.all(imagePromptList.map((item, idx) => generateSingleImage(item, idx)));

        console.log('✅ 所有图片生成完成');
        console.log('📊 生成图片数量:', imageUrls.filter(Boolean).length);
        console.log('');

        return imageUrls;
    } catch (error) {
        console.error('❌ 批量生成图片失败:', error.message);
        throw error;
    }
};

// ==============================
// 获取首帧和尾帧
// 功能：从图片URL数组中提取相邻的首尾帧对
// 输入：imageUrls（图片URL数组）
// 输出：{ firstFrames, lastFrames }（首尾帧数组对）
// 说明：用于视频生成的首尾帧参考
// 例如：[img1, img2, img3] -> firstFrames=[img1, img2], lastFrames=[img2, img3]
// ==============================
exports.getFirstLastFrames = (imageUrls) => {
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

//获取首尾帧（从分镜图片对象列表中提取）
exports.getFirstLastFramesFromKeyframeImages = (keyframeImageList) => {
    if (!Array.isArray(keyframeImageList) || keyframeImageList.length === 0) {
        throw new Error('keyframeImageList为空');
    }

    const firstFrames = [];
    const lastFrames = [];

    keyframeImageList.forEach((item, index) => {
        if (!item.startImageUrl || !item.endImageUrl) {
            throw new Error(`第${index + 1}个分镜缺少首帧或尾帧图片`);
        }

        firstFrames.push(item.startImageUrl);
        lastFrames.push(item.endImageUrl);
    });

    return { firstFrames, lastFrames };
};