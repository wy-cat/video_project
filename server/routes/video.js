const express = require('express');
const router = express.Router();
const { generateStoryOutline, generateShotScript, generateImagePrompts, generateVideoPrompts, generateKeyframeChainPrompts } = require('../utils/llm');
const { generateImages, generateImageFromPrompt, generateKeyframeImages } = require('../utils/image');
const { generateVideos, mosaicVideos, addBgmToVideo } = require('../utils/video');
const { generateTaskId, saveTask, getTask, getStepData, getStyleData, getAllTasks, deleteTask } = require('../utils/cache');
const { waitForUserConfirmation, confirmStep, getWaitingTasks } = require('../utils/stepConfirmation');


// ==============================
// 删除任务接口
// ==============================
router.delete('/task/:taskId', async (req, res) => {
    try {
        const { taskId } = req.params;
        await deleteTask(taskId);

        res.json({
            success: true,
            message: '任务已删除'
        });
    } catch (error) {
        console.error('❌ 删除任务失败:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==============================
// 确认步骤继续执行接口
// ==============================
router.post('/confirm-step', async (req, res) => {
    try {
        const { taskId, step } = req.body;

        if (!taskId || !step) {
            return res.status(400).json({
                success: false,
                error: '缺少taskId或step参数'
            });
        }

        console.log(`📥 收到确认请求: taskId=${taskId}, step=${step}`);

        // ���发步骤继续执行
        const success = confirmStep(taskId, step);

        if (success) {
            res.json({
                success: true,
                message: `步骤${step}已确认，继续执行`
            });
        } else {
            res.status(404).json({
                success: false,
                error: `步骤${step}不在等待状态`
            });
        }
    } catch (error) {
        console.error('❌ 确认步骤失败:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==============================
// 获取等待中的任务列表接口
// ==============================
router.get('/waiting-tasks', async (req, res) => {
    try {
        const waitingTasks = getWaitingTasks();
        res.json({
            success: true,
            tasks: waitingTasks
        });
    } catch (error) {
        console.error('❌ 获取等待任务失败:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==============================
// 进度事件发送函数
// 功能：通过SSE发送进度消息到前端
// 支持单行或多行消息，每行会在前端单独显示
// ==============================
const sendProgress = (res, step, message, percentage, result = null) => {
    res.write(`data: ${JSON.stringify({ step, message, percentage, result })}\n\n`);
    console.log(`[SSE发送] ${message}`);
};

// ==============================
// 获取所有任务列表接口
// ==============================
router.get('/tasks', async (req, res) => {
    try {
        const tasks = await getAllTasks();
        res.json({
            success: true,
            tasks: tasks
        });
    } catch (error) {
        console.error('❌ 获取任务列表失败:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==============================
// 获取任务详情接口
// ==============================
router.get('/task/:taskId', async (req, res) => {
    try {
        const { taskId } = req.params;
        const task = await getTask(taskId);

        if (!task) {
            return res.status(404).json({ success: false, error: '任务不存在' });
        }

        res.json({
            success: true,
            task: task
        });
    } catch (error) {
        console.error('❌ 获取任务详情失败:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==============================
// 删除任务接口
// ==============================
router.delete('/task/:taskId', async (req, res) => {
    try {
        const { taskId } = req.params;
        await deleteTask(taskId);

        res.json({
            success: true,
            message: '任务已删除'
        });
    } catch (error) {
        console.error('❌ 删除任务失败:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==============================
// 更新任务步骤数据接口
// ==============================
router.put('/task/:taskId/step/:stepNum', async (req, res) => {
    try {
        const { taskId, stepNum } = req.params;
        const { data } = req.body;

        if (!data) {
            return res.status(400).json({ success: false, error: '缺少data参数' });
        }

        // 获取任务
        const task = await getTask(taskId);
        if (!task) {
            return res.status(404).json({ success: false, error: '任务不存在' });
        }

        // 更新步骤数据
        const step = parseInt(stepNum);
        await saveTask(taskId, task.inputs, step, data);

        console.log(`✅ 任务 ${taskId} 的步骤 ${step} 已更新`);

        res.json({
            success: true,
            message: '步骤数据已更新'
        });
    } catch (error) {
        console.error('❌ 更新步骤数据失败:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// 根据关键帧提示词-生成-首尾帧图片，并返回图片URL列表
function flattenKeyframePrompts(keyframePromptList) {
    const flatPrompts = [];
    const map = [];

    keyframePromptList.forEach((item, shotIndex) => {
        flatPrompts.push(item.startFramePrompt);
        map.push({
            shotIndex,
            shot_id: item.shot_id,
            frameType: 'start'
        });

        flatPrompts.push(item.endFramePrompt);
        map.push({
            shotIndex,
            shot_id: item.shot_id,
            frameType: 'end'
        });
    });

    return { flatPrompts, map };
}

function buildKeyframeImageListFromFlat(keyframePromptList, flatImageUrls) {
    return keyframePromptList.map((item, index) => {
        const startIndex = index * 2;
        const endIndex = index * 2 + 1;

        return {
            shot_id: item.shot_id,
            startImageUrl: flatImageUrls[startIndex],
            endImageUrl: flatImageUrls[endIndex]
        };
    });
}

function getVideoFramesFromKeyframeImages(keyframeImageList) {
    const firstFrames = [];
    const lastFrames = [];

    keyframeImageList.forEach(item => {
        firstFrames.push(item.startImageUrl);
        lastFrames.push(item.endImageUrl);
    });

    return { firstFrames, lastFrames };
}

function getPromptTextFromVideoPromptList(videoPromptList) {
    return videoPromptList.map(item => {
        if (typeof item === 'string') return item;
        return item.videoPrompt;
    });
}

function buildVideoGenerationInputs(videoPromptList, frameImages) {
    const frameImageMap = new Map(
        frameImages.map(item => [Number(item.frame_id), item.imageUrl])
    );

    const prompts = [];
    const firstFrames = [];
    const lastFrames = [];
    const durations = [];

    for (const item of videoPromptList) {
        const startImage = frameImageMap.get(Number(item.start_frame_id));
        const endImage = frameImageMap.get(Number(item.end_frame_id));

        if (!startImage) {
            throw new Error(`找不到 start_frame_id=${item.start_frame_id} 对应图片`);
        }
        if (!endImage) {
            throw new Error(`找不到 end_frame_id=${item.end_frame_id} 对应图片`);
        }

        prompts.push(item.videoPrompt);
        firstFrames.push(startImage);
        lastFrames.push(endImage);
        durations.push(item.duration || 5);
    }

    return { prompts, firstFrames, lastFrames, durations };
}

// ==============================
// SSE 实时进度接口（支持断点续传）
// 功能：通过 Server-Sent Events 实时推送生成进度
// 参数：taskId（任务ID）, startStep（从第几步开始，默认1）
// ==============================
router.get('/generate-full-video-stream', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('Access-Control-Allow-Origin', '*');

    try {
        // 解析请求参数
        const { role1, role2, scene, style, bgmKeyword, taskId: existingTaskId, startStep } = req.query;
        const startStepNum = parseInt(startStep) || 1;

        console.log('📝 接收参数:', { role1, role2, scene, style, bgmKeyword, existingTaskId, startStep: startStepNum });

        // 生成或使用现有任务ID
        const inputs = { role1, role2, scene, style };
        const taskId = existingTaskId || generateTaskId(inputs);
        console.log(`📌 任务ID: ${taskId}`);

        // 初始化变量
        let storyResult, shotScript, keyframeChain, scene_detail, frameImages, roles, shot_lists, imagePromptList, imageUrls, firstFrames, lastFrames, videoPromptList, videoUrls, mosaicedVideo, finalVideo;

        // ==============================
        // 步骤1: 生成故事大纲
        // ==============================
        if (startStepNum <= 1) {
            sendProgress(res, 1, '正在生成故事...', 10);

            storyResult = await generateStoryOutline(role1, role2, scene, style);

            // 保存故事大纲到缓存
            await saveTask(taskId, inputs, 1, { storyResult });

            console.log('✅ 故事大纲生成完成');
            console.log('📄 故事内容:', storyResult);

            sendProgress(res, 1, '✅ 故事大纲生成完成！！！', 15, { storyResult });

            sendProgress(res, 1, '⏸️ 等待用户确认...', 15, {
                waitingForConfirmation: true,
                taskId,
                nextStep: 2
            });
            await waitForUserConfirmation(taskId, 1, res);
            sendProgress(res, 1, '▶️ 用户已确认，继续执行...', 15);
        } else {
            sendProgress(res, 1, '⏭️ 跳过步骤1（使用缓存数据）', 15);

            const cachedData = await getStepData(taskId, 1);
            storyResult = cachedData?.storyResult;

            if (!storyResult) throw new Error('缓存中找不到故事数据');
        }

        // ==============================
        // 步骤2: 生成分镜脚本
        // ==============================
        if (startStepNum <= 2) {
            sendProgress(res, 2, '正在生成结构化分镜...', 20);

            shotScript = await generateShotScript(storyResult, style);

            await saveTask(taskId, inputs, 2, { shotScript });

            console.log('✅ 分镜脚本生成完成');
            console.log('📍 分镜脚本:', shotScript);

            sendProgress(res, 2, '✅ 分镜脚本生成完成！', 25, { shotScript });

            sendProgress(res, 2, '⏸️ 等待用户确认...', 25, {
                waitingForConfirmation: true,
                taskId,
                nextStep: 3
            });

            await waitForUserConfirmation(taskId, 2, res);
            sendProgress(res, 2, '▶️ 用户已确认，继续执行...', 25);
        } else {
            sendProgress(res, 2, '⏭️ 跳过步骤2（使用缓存数据）', 25);

            const cachedData = await getStepData(taskId, 2);
            shotScript = cachedData?.shotScript;

            if (!shotScript) throw new Error('缓存中找不到分镜脚本数据');
        }

        // ==============================
        // 步骤3: 生成关键帧提示词
        // ==============================
        if (startStepNum <= 3) {
            sendProgress(res, 3, '正在生成首尾帧关键帧提示词...', 30);

            keyframeChain = await generateKeyframeChainPrompts(shotScript, style);

            await saveTask(taskId, inputs, 3, { keyframeChain });

            console.log('🖼️ 首尾帧关键帧提示词:', keyframeChain);
            sendProgress(res, 3, '✅ 首尾帧关键帧提示词生成完成！', 35, { keyframeChain });

            sendProgress(res, 3, '⏸️ 等待用户确认...', 35, {
                waitingForConfirmation: true,
                taskId,
                nextStep: 4
            });

            await waitForUserConfirmation(taskId, 3, res);
            sendProgress(res, 3, '▶️ 用户已确认，继续执行...', 35);
        } else {
            sendProgress(res, 3, '⏭️ 跳过步骤3（使用缓存数据）', 35);

            const cachedData = await getStepData(taskId, 3);

            // 缓存中拿取数据
            keyframeChain = cachedData?.keyframeChain;

            if (!keyframeChain) {
                throw new Error('缓存中找不到首尾帧关键帧提示词数据');
            }
        }

        // ==============================
        // 步骤4: 生成连续关键帧图片链（支持断点续传）
        // ==============================
        if (startStepNum <= 4) {
            sendProgress(res, 4, '正在生成连续关键帧图片...', 40);

            frameImages = await generateKeyframeImages(keyframeChain, {
                cachedFrameImages: (await getStepData(taskId, 4))?.frameImages || [],
                onItemSuccess: async (item, index, currentFrameImages) => {
                    await saveTask(taskId, inputs, 4, {
                        frameImages: currentFrameImages,
                        keyframeChain,
                        complete: false
                    });

                    const currentCount = currentFrameImages.filter(Boolean).length;
                    const total = keyframeChain.keyframes.length;

                    sendProgress(
                        res,
                        4,
                        `生成关键帧图片 ${currentCount}/${total}...`,
                        40 + (currentCount / total) * 10,
                        {
                            frameImages: currentFrameImages,
                            keyframeChain,
                            currentFrame: item,
                            currentIndex: index,
                            partial: true
                        }
                    );
                }
            });

            await saveTask(taskId, inputs, 4, {
                frameImages,
                keyframeChain,
                complete: true
            });

            sendProgress(res, 4, '✅ 连续关键帧图片生成完成！', 50, {
                frameImages,
                keyframeChain
            });

            sendProgress(res, 4, '⏸️ 等待用户确认...', 50, {
                waitingForConfirmation: true,
                taskId,
                nextStep: 5
            });

            await waitForUserConfirmation(taskId, 4, res);
            sendProgress(res, 4, '▶️ 用户已确认，继续执行...', 50);
        } else {
            sendProgress(res, 4, '⏭️ 跳过步骤4（使用缓存数据）', 50);

            const cachedData = await getStepData(taskId, 4);
            frameImages = cachedData?.frameImages;

            if (!Array.isArray(frameImages) || frameImages.length === 0) {
                throw new Error('缓存中找不到连续关键帧图片数据');
            }
        }

        // ==============================
        // 步骤5: 生成视频提示词
        // ==============================
        if (startStepNum <= 5) {
            sendProgress(res, 5, '正在生成视频提示词...', 55);

            videoPromptList = await generateVideoPrompts(shotScript, keyframeChain, style);

            await saveTask(taskId, inputs, 5, { videoPromptList });

            console.log('🎬 视频提示词:', videoPromptList);
            sendProgress(res, 5, '✅ 视频提示词生成完成！', 60, { videoPromptList });

            sendProgress(res, 5, '⏸️ 等待用户确认...', 60, {
                waitingForConfirmation: true,
                taskId,
                nextStep: 6
            });

            await waitForUserConfirmation(taskId, 5, res);
            sendProgress(res, 5, '▶️ 用户已确认，继续执行...', 60);
        } else {
            sendProgress(res, 5, '⏭️ 跳过步骤5（使用缓存数据）', 60);

            const cachedData = await getStepData(taskId, 5);
            videoPromptList = cachedData?.videoPromptList;

            if (!videoPromptList) {
                throw new Error('缓存中找不到视频提示词数据');
            }
        }

        // ==============================
        // 步骤6: 提取首尾帧并批量生成视频（支持断点续传）
        // ==============================
        if (startStepNum <= 6) {
            sendProgress(res, 6, '正在生成视频...', 65);

            if (!Array.isArray(frameImages) || frameImages.length === 0) {
                const cachedStep4 = await getStepData(taskId, 4);
                frameImages = cachedStep4?.frameImages;
            }

            if (!Array.isArray(frameImages) || frameImages.length === 0) {
                throw new Error('步骤6缺少 frameImages，无法生成视频');
            }

            // const videoPromptTexts = getPromptTextFromVideoPromptList(videoPromptList);
            const {
                prompts: videoPromptTexts,
                firstFrames,
                lastFrames,
                durations
            } = buildVideoGenerationInputs(videoPromptList, frameImages);

            const cachedStep6 = await getStepData(taskId, 6);
            const cachedVideoUrls = Array.isArray(cachedStep6?.videoUrls)
                ? cachedStep6.videoUrls
                : [];

            const videoUrlItems = new Array(videoPromptTexts.length);

            for (let i = 0; i < cachedVideoUrls.length; i++) {
                videoUrlItems[i] = cachedVideoUrls[i];
            }

            const pendingVideoJobs = [];

            for (let i = 0; i < videoPromptTexts.length; i++) {
                if (!videoUrlItems[i]) {
                    pendingVideoJobs.push({
                        index: i,
                        prompt: videoPromptTexts[i],
                        firstFrame: firstFrames[i],
                        lastFrame: lastFrames[i],
                        duration: durations[i]
                    });
                }
            }

            if (pendingVideoJobs.length > 0) {
                const pendingPrompts = pendingVideoJobs.map(item => item.prompt);
                const pendingFirstFrames = pendingVideoJobs.map(item => item.firstFrame);
                const pendingLastFrames = pendingVideoJobs.map(item => item.lastFrame);
                const pendingDurations = pendingVideoJobs.map(item => item.duration);

                await generateVideos(pendingPrompts, pendingFirstFrames, pendingLastFrames, {
                    durations: pendingDurations,
                    onItemSuccess: async (item, idx) => {
                        const originalIndex = pendingVideoJobs[idx].index;
                        const meta = videoPromptList[originalIndex];

                        videoUrlItems[originalIndex] = {
                            clip_id: meta?.clip_id || originalIndex + 1,
                            shot_id: meta?.shot_id || originalIndex + 1,
                            start_frame_id: meta?.start_frame_id,
                            end_frame_id: meta?.end_frame_id,
                            videoUrl: item.videoUrl,
                            taskId: item.taskId
                        };

                        await saveTask(taskId, inputs, 6, {
                            videoUrls: videoUrlItems,
                            videoPromptList,
                            frameImages,
                            keyframeChain
                        });

                        const currentCount = videoUrlItems.filter(Boolean).length;

                        sendProgress(
                            res,
                            6,
                            `生成视频 ${currentCount}/${videoPromptTexts.length}...`,
                            65 + (currentCount / videoPromptTexts.length) * 20
                        );
                    }
                });
            } else {
                console.log('✅ 所有视频已缓存，无需重新生成');
            }

            await saveTask(taskId, inputs, 6, {
                videoUrls: videoUrlItems,
                videoPromptList,
                frameImages,
                keyframeChain
            });

            sendProgress(res, 6, '✅ 视频生成完成！', 85, {
                videoUrls: videoUrlItems,
                videoPromptList,
                frameImages
            });

            videoUrls = videoUrlItems;

            sendProgress(res, 6, '⏸️ 等待用户确认...', 85, {
                waitingForConfirmation: true,
                taskId,
                nextStep: 7
            });

            await waitForUserConfirmation(taskId, 6, res);
            sendProgress(res, 6, '▶️ 用户已确认，继续执行...', 85);
        } else {
            sendProgress(res, 6, '⏭️ 跳过步骤6（使用缓存数据）', 85);

            const cachedData = await getStepData(taskId, 6);
            videoUrls = cachedData?.videoUrls;

            if (!videoUrls) {
                throw new Error('缓存中找不到视频URL数据');
            }
        }

        // ==============================
        // 步骤7: 拼接视频
        // ==============================
        if (startStepNum <= 7) {
            sendProgress(res, 7, '拼接视频...', 80);

            const pureVideoUrls = videoUrls.map(item => {
                if (typeof item === 'string') return item;
                return item.videoUrl;
            }).filter(Boolean);

            mosaicedVideo = await mosaicVideos(pureVideoUrls);

            await saveTask(taskId, inputs, 7, { mosaicedVideo });

            sendProgress(res, 7, '✅ 视频拼接完成！', 92, { mosaicedVideo });

            // 等待用户确认
            sendProgress(res, 7, '⏸️ 等待用户确认...', 90, {
                waitingForConfirmation: true,
                taskId,
                nextStep: 8
            });
            await waitForUserConfirmation(taskId, 7, res);
            sendProgress(res, 7, '▶️ 用户已确认，继续执行...', 90);
        } else {
            sendProgress(res, 7, '⏭️ 跳过步骤7（使用缓存数据）', 90);
            const cachedData = await getStepData(taskId, 7);
            mosaicedVideo = cachedData?.mosaicedVideo;
            if (!mosaicedVideo) throw new Error('缓存中找不到拼接视频数据');
        }

        // ==============================
        // 步骤8: 添加BGM
        // ==============================
        if (startStepNum <= 8) {
            sendProgress(res, 8, '添加BGM...', 95);
            finalVideo = await addBgmToVideo(mosaicedVideo, bgmKeyword);

            // 保存最终视频到缓存
            await saveTask(taskId, inputs, 8, { finalVideo });

            console.log('✅ BGM添加完成');
            console.log('🎬 最终视频:', finalVideo);
            sendProgress(res, 8, '✅ BGM添加完成', 98);
        } else {
            sendProgress(res, 8, '⏭️ 跳过步骤8（使用缓存数据）', 98);
            const cachedData = await getStepData(taskId, 8);
            finalVideo = cachedData?.finalVideo;
            if (!finalVideo) throw new Error('缓存中找不到最终视频数据');
        }

        // ==============================
        // 发送最终结果
        // ==============================
        console.log('🎉 全部流程完成！');
        await saveTask(taskId, inputs, 8, { finalVideo });
        res.write(`data: ${JSON.stringify({
            step: 'complete',
            message: '🎉 全部流程完成！',
            percentage: 100,
            result: {
                success: true,
                taskId,
                finalVideoUrl: finalVideo,
                storyResult,
                shotScript,
                keyframeChain,
                frameImages,
                videoPromptList,
                videoUrls
            }
        })}\n\n`);
        res.end();
    } catch (error) {
        console.error('❌ 错误:', error.message);
        console.error('📋 错误堆栈:', error.stack);
        res.write(`data: ${JSON.stringify({
            step: 'error',
            message: `❌ 错误：${error.message}`,
            percentage: 0
        })}\n\n`);
        res.end();
    }
});

// ==============================
// POST 接口（兼容性保留）
// 功能：同步方式生成完整视频（不推荐，建议使用SSE接口）
// ==============================
// router.post('/generate-full-video', async (req, res) => {
//     try {
//         // 解析请求体参数
//         const { role1, role2, scene, style, bgmKeyword } = req.body;
//         console.log('📝 接收参数:', { role1, role2, scene, style, bgmKeyword });

//         // ==============================
//         // 1. 生成故事大纲
//         // 输入：role1, role2, scene, style
//         // 输出：story（武侠故事文本）
//         // ==============================
//         console.log('🎬 [步骤1] 生成故事大纲...');
//         const storyOutline = await generateStoryOutline(role1, role2, scene, style);
//         const story = storyOutline.story;
//         console.log('✅ 故事大纲生成完成，长度:', story.length, '字符');
//         console.log('📄 故事内容预览:', story.substring(0, 100) + '...');

//         // ==============================
//         // 2. 生成分镜脚本
//         // 输入：story（故事文本）
//         // 输出：scene_detail（场景细节）, roles（角色信息）, shot_lists（分镜列表）
//         // ==============================
//         console.log('🎬 [步骤2] 生成分镜脚本...');
//         const shotScript = await generateShotScript(story);
//         const { scene_detail, roles, shot_lists } = shotScript;
//         console.log('✅ 分镜脚本生成完成');
//         console.log('📍 场景细节:', scene_detail);
//         console.log('👥 角色数量:', roles.length);
//         console.log('🎬 分镜数量:', shot_lists.length);

//         // ==============================
//         // 3. 生成关键帧提示词
//         // 输入：shot_lists（分镜列表）, scene_detail（场景）, roles（角色）, style（风格）
//         // 输出：imagePromptList（关键帧提示词数组）
//         // ==============================
//         console.log('🎬 [步骤3] 生成关键帧提示词...');
//         const imagePromptList = await generateImagePrompts(shot_lists, scene_detail, roles, style);
//         console.log('✅ 关键帧提示词生成完成');
//         console.log('🖼️ 关键帧提示词数量:', imagePromptList.length);
//         console.log('📝 第一条提示词预览:', imagePromptList[0]?.substring(0, 80) + '...');

//         // ==============================
//         // 4. 文生图（调用图片生成API）
//         // 输入：imagePromptList（关键帧提示词数组）
//         // 输出：imageUrls（图片URL数组）
//         // ==============================
//         console.log('🎬 [步骤4] 生成图片...');
//         const imageList = await generateImages(imagePromptList);
//         const imageUrls = imageList.map(item => item.imageUrl);
//         console.log('✅ 图片生成完成');
//         console.log('🎨 生成图片数量:', imageUrls.length);
//         console.log('🔗 第一张图片URL:', imageUrls[0]);

//         // ==============================
//         // 5. 获取首帧尾帧
//         // 功能：从图片URL数组中提取相邻的首尾帧对
//         // 输入：imageUrls（图片URL数组）
//         // 输出：firstFrames（首帧数组）, lastFrames（尾帧数组）
//         // 说明：用于视频生成的首尾帧参考
//         // ==============================
//         console.log('🎬 [步骤5] 提取首帧尾帧...');
//         const { firstFrames, lastFrames } = getFirstLastFrames(imageUrls);
//         console.log('✅ 首帧尾帧提取完成');
//         console.log('🎞️ 首帧数量:', firstFrames.length);
//         console.log('🎞️ 尾帧数量:', lastFrames.length);

//         // ==============================
//         // 6. 生成视频提示词
//         // 输入：imagePromptList（关键帧提示词数组）
//         // 输出：videoPromptList（视频提示词数组，数量 = 图片数 - 1）
//         // 说明：根据相邻两张图片生成过渡动画的视频提示词
//         // ==============================
//         console.log('🎬 [步骤6] 生成视频提示词...');
//         const videoPromptList = await generateVideoPrompts(imagePromptList);
//         console.log('✅ 视频提示词生成完成');
//         console.log('🎬 视频提示词数量:', videoPromptList.length);
//         console.log('📝 第一条视频提示词预览:', videoPromptList[0]?.substring(0, 80) + '...');

//         // ==============================
//         // 7. 批量生成视频
//         // 功能：循环调用视频生成API，为每对首尾帧生成过渡视频
//         // 输入：videoPromptList（视频提示词）, firstFrames（首帧）, lastFrames（尾帧）
//         // 输出：videoUrls（视频URL数组）
//         // 说明：每个视频任务会轮询查询直到完成
//         // ==============================
//         console.log('🎬 [步骤7] 批量生成视频...');
//         const videoUrls = await generateVideos(videoPromptList, firstFrames, lastFrames);
//         console.log('✅ 所有视频生成完成');
//         console.log('📹 生成视频数量:', videoUrls.length);

//         // ==============================
//         // 8. 拼接视频
//         // 功能：将多个视频片段拼接成一个完整视频
//         // 输入：videoUrls（视频URL数组）
//         // 输出：mosaicedVideo（拼接后的视频路径/URL）
//         // ==============================
//         console.log('🎬 [步骤8] 拼接视频...');
//         const mosaicedVideo = await mosaicVideos(videoUrls);
//         console.log('✅ 视频拼接完成');
//         console.log('🎬 拼接后视频:', mosaicedVideo);

//         // ==============================
//         // 9. 添加BGM
//         // 功能：根据关键词获取BGM并混音到视频中
//         // 输入：mosaicedVideo（视频路径）, bgmKeyword（BGM关��词）
//         // 输出：finalVideo（最终视频路径/URL）
//         // ==============================
//         console.log('🎬 [步骤9] 添加BGM...');
//         const finalVideo = await addBgmToVideo(mosaicedVideo, bgmKeyword);
//         console.log('✅ BGM合成完成');
//         console.log('🎵 BGM关键词:', bgmKeyword);
//         console.log('🎬 最终视频:', finalVideo);

//         // ==============================
//         // 返回结果
//         // ==============================
//         console.log('🎉 全部流程完成！');
//         res.json({
//             success: true,
//             finalVideoUrl: finalVideo,
//             story,
//             imageUrls,
//             videoUrls
//         });
//     } catch (error) {
//         console.error('❌ 错误:', error.message);
//         console.error('📋 错误堆栈:', error.stack);
//         res.status(500).json({ success: false, error: error.message });
//     }
// });

//单个提示词，图片，视频重新生成接口
router.post('/task/:taskId/single-regenerate', async (req, res) => {
    try {
        const { taskId } = req.params;
        const { step, index } = req.body;

        const stepNum = Number(step);
        const itemIndex = Number(index);

        if (!taskId) throw new Error('taskId不能为空');
        if (![3, 4, 5, 6].includes(stepNum)) throw new Error('只支持步骤3、4、5、6单项重新生成');
        if (Number.isNaN(itemIndex) || itemIndex < 0) throw new Error('index无效');

        const task = await getTask(taskId);
        if (!task) throw new Error('任务不存在');

        const style = await getStyleData(taskId);
        const step1 = await getStepData(taskId, 1);
        const step2 = await getStepData(taskId, 2);
        const step3 = await getStepData(taskId, 3);
        const step4 = await getStepData(taskId, 4);
        const step5 = await getStepData(taskId, 5);
        const step6 = await getStepData(taskId, 6);

        // 步骤3：单个关键帧提示词
        if (stepNum === 3) {
            const shotScript = step2?.shotScript;
            if (!shotScript) throw new Error('缺少步骤2分镜脚本数据');

            const shotLists = shotScript.shot_lists || [];
            const shot = shotLists[itemIndex];

            if (!shot) throw new Error(`找不到第${itemIndex + 1}个分镜`);

            const oneShotScript = {
                ...shotScript,
                shot_lists: [shot]
            };

            const newList = await generateImagePrompts(oneShotScript, style);
            const newItem = newList[0];

            const keyframePromptList = step3?.keyframePromptList || [];
            keyframePromptList[itemIndex] = newItem;

            await saveTask(taskId, task.inputs, 3, {
                ...step3,
                keyframePromptList
            });

            // 后续对应图片、视频提示词、视频都应失效
            // 简单做法：这里只返回新提示词，由用户后续重新生成步骤4/5/6
            return res.json({
                success: true,
                data: newItem
            });
        }

        // 步骤4：单张图片
        // if (stepNum === 4) {
        //     const imagePromptList = step3?.imagePromptList || [];
        //     const prompt = imagePromptList[itemIndex];

        //     if (!prompt) throw new Error(`找不到第${itemIndex + 1}张图片的提示词`);

        //     const result = await generateImageFromPrompt(prompt);
        //     const newImageUrl = result.imageUrl;

        //     const imageUrls = step4?.imageUrls || [];
        //     imageUrls[itemIndex] = newImageUrl;

        //     await saveTask(taskId, task.inputs, 4, {
        //         ...step4,
        //         imageUrls
        //     });

        //     return res.json({
        //         success: true,
        //         data: {
        //             imageUrl: newImageUrl
        //         }
        //     });
        // }

        // 步骤5：单个视频提示词
        if (stepNum === 5) {
            const shotScript = step2?.shotScript;
            const keyframePromptList = step3?.keyframePromptList || [];

            if (!shotScript) throw new Error('缺少步骤2分镜数据');

            const shot = shotScript.shot_lists?.[itemIndex];
            const keyframe = keyframePromptList[itemIndex];

            if (!shot) throw new Error(`找不到第${itemIndex + 1}个分镜`);
            if (!keyframe) throw new Error(`找不到第${itemIndex + 1}个关键帧提示词`);

            const oneShotScript = {
                ...shotScript,
                shot_lists: [shot]
            };

            const newVideoPromptList = await generateVideoPrompts(
                oneShotScript,
                [keyframe],
                style
            );

            const newVideoPrompt = newVideoPromptList[0];

            const videoPromptList = step5?.videoPromptList || [];
            videoPromptList[itemIndex] = newVideoPrompt;

            await saveTask(taskId, task.inputs, 5, {
                ...step5,
                videoPromptList
            });

            return res.json({
                success: true,
                data: newVideoPrompt
            });
        }

        // 步骤6：单个视频
        if (stepNum === 6) {
            const keyframeImageList = step4?.keyframeImageList || [];
            const videoPromptList = step5?.videoPromptList || [];

            const imageItem = keyframeImageList[itemIndex];
            const promptItem = videoPromptList[itemIndex];

            if (!imageItem) throw new Error(`找不到第${itemIndex + 1}个分镜的首尾帧图片`);
            if (!promptItem) throw new Error(`找不到第${itemIndex + 1}个视频提示词`);

            const videoPrompt = typeof promptItem === 'string'
                ? promptItem
                : promptItem.videoPrompt;

            const videoResultList = await generateVideos(
                [videoPrompt],
                [imageItem.startImageUrl],
                [imageItem.endImageUrl]
            );

            const newVideoUrl = videoResultList[0];

            const videoUrls = step6?.videoUrls || [];
            videoUrls[itemIndex] = {
                shot_id: promptItem.shot_id || imageItem.shot_id || itemIndex + 1,
                videoUrl: newVideoUrl
            };

            await saveTask(taskId, task.inputs, 6, {
                ...step6,
                videoUrls
            });

            return res.json({
                success: true,
                data: {
                    videoUrl: newVideoUrl
                }
            });
        }

    } catch (error) {
        console.error('❌ 单项重新生成失败:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});


router.post('/task/:taskId/regenerate-step', async (req, res) => {
    try {
        const { taskId } = req.params;
        const { step } = req.body;

        const stepNum = Number(step);
        if (!stepNum || stepNum < 1 || stepNum > 8) {
            return res.status(400).json({
                success: false,
                error: '无效的步骤号'
            });
        }

        const task = await getTask(taskId);
        if (!task) {
            return res.status(404).json({
                success: false,
                error: '任务不存在'
            });
        }

        // 关键：删除当前步骤及后续缓存
        await deleteStepsFrom(taskId, stepNum);

        res.json({
            success: true,
            message: `步骤${stepNum}及后续步骤缓存已清理，可以重新生成`,
            startStep: stepNum
        });
    } catch (error) {
        console.error('❌ 步骤重新生成初始化失败:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// 单帧图片重新生成接口（推荐使用上面更通用的 /single-regenerate 接口，传 step=4 和 index 即可）
router.post('/task/:taskId/single-regenerate-frame-image', async (req, res) => {
    try {
        const { taskId } = req.params;
        const { index, frameType } = req.body;

        const itemIndex = Number(index);
        if (!['start', 'end'].includes(frameType)) {
            throw new Error('frameType 只能是 start 或 end');
        }

        const task = await getTask(taskId);
        if (!task) throw new Error('任务不存在');

        const step3 = await getStepData(taskId, 3);
        const step4 = await getStepData(taskId, 4);

        const keyframePromptList = step3?.keyframePromptList || [];
        const keyframeImageList = step4?.keyframeImageList || [];

        const promptItem = keyframePromptList[itemIndex];
        if (!promptItem) throw new Error(`找不到第${itemIndex + 1}个关键帧提示词`);

        const prompt = frameType === 'start'
            ? promptItem.startFramePrompt
            : promptItem.endFramePrompt;

        if (!prompt) throw new Error('找不到对应关键帧提示词');

        const result = await generateImageFromPrompt(prompt);
        const imageUrl = result.imageUrl;

        if (!keyframeImageList[itemIndex]) {
            keyframeImageList[itemIndex] = {
                shot_id: promptItem.shot_id || itemIndex + 1,
                startImageUrl: '',
                endImageUrl: ''
            };
        }

        if (frameType === 'start') {
            keyframeImageList[itemIndex].startImageUrl = imageUrl;
        } else {
            keyframeImageList[itemIndex].endImageUrl = imageUrl;
        }

        await saveTask(taskId, task.inputs, 4, {
            ...step4,
            keyframeImageList
        });

        return res.json({
            success: true,
            data: {
                imageUrl,
                frameType,
                index: itemIndex
            }
        });
    } catch (error) {
        console.error('❌ 单帧图片重新生成失败:', error.message);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

module.exports = router;
