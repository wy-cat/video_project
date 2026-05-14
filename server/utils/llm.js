const { ChatOpenAI } = require("@langchain/openai");
const fs = require("fs/promises");
const path = require("path");
const { LLM } = require('../config');
const { loadPrompt, safeJsonParse, stringifyForPrompt } = require('./common');
// 初始化 LLM（你指定的 gpt-5.4-high）
const llm = new ChatOpenAI({
    apiKey: LLM.API_KEY,
    configuration: { baseURL: LLM.BASE_URL },
    modelName: LLM.MODEL_NAME,
    temperature: 0.7,
});



// 获取当前分镜的前一个和后一个分镜（如果存在）
// function getPreviousShot(shotLists, index) {
//     return index > 0 ? shotLists[index - 1] : null;
// }
// function getNextShot(shotLists, index) {
//     return index < shotLists.length - 1 ? shotLists[index + 1] : null;
// }

// ------------------------------
// 1. 生成故事大纲（从 story.md 读取）
// ------------------------------
exports.generateStoryOutline = async (role1, role2, scene, style) => {
    try {
        console.log('\n📖 [generateStoryOutline] 开始生成故事');
        console.log('📝 参数:', { role1, role2, scene, style });

        let template = await loadPrompt("story.md");

        template = template
            .replaceAll("{{role1}}", role1)
            .replaceAll("{{role2}}", role2)
            .replaceAll("{{scene}}", scene)
            .replaceAll("{{style}}", style);

        const res = await llm.invoke(template);
        const content = res.content.trim();

        const json = safeJsonParse(content, 'generateStoryOutline');

        if (!json.story) {
            throw new Error('故事生成结果缺少 story 字段');
        }

        return json;
    } catch (error) {
        console.error('❌ 生成故事失败:', error.message);
        throw error;
    }
};

// ------------------------------
// 2. 生成分镜脚本（从 shot.md 读取）
// ------------------------------
exports.generateShotScript = async (storyResult, style) => {
    try {
        console.log('\n🎬 [generateShotScript] 开始生成结构化分镜');

        if (!storyResult || !storyResult.story) {
            throw new Error('generateShotScript 缺少 storyResult.story');
        }

        let template = await loadPrompt("shot.md");

        template = template
            .replaceAll("{{story}}", storyResult.story || '')
            .replaceAll("{{story_core}}", storyResult.story_core || '')
            .replaceAll("{{main_emotion_arc}}", storyResult.main_emotion_arc || '')
            .replaceAll("{{key_visual_motifs}}", stringifyForPrompt(storyResult.key_visual_motifs || []))
            .replaceAll("{{suggested_video_rhythm}}", storyResult.suggested_video_rhythm || '')
            .replaceAll("{{style}}", style || '');

        console.log('📝 生成分镜脚本中，请耐心等待');
        const res = await llm.invoke(template);
        const content = res.content.trim();

        const json = safeJsonParse(content, 'generateShotScript');

        if (!json.visual_bible) throw new Error('分镜结果缺少 visual_bible');
        if (!Array.isArray(json.roles)) throw new Error('分镜结果缺少 roles 数组');
        if (!json.scene_detail) throw new Error('分镜结果缺少 scene_detail');
        if (!Array.isArray(json.shot_lists)) throw new Error('分镜结果缺少 shot_lists 数组');

        return json;
    } catch (error) {
        console.error('❌ 生成分镜失败:', error.message);
        throw error;
    }
};

// ------------------------------
// 3. 生成每个分镜的首尾帧关键帧提示词（从 image_prompt.md 读取）
// 并发生成所有关键帧提示词
// ------------------------------
// exports.generateImagePrompts = async (shotScript, style) => {
//     try {
//         console.log('\n🖼️ [generateImagePrompts] 开始生成首尾帧关键帧提示词');

//         const { visual_bible, roles, scene_detail, shot_lists } = shotScript || {};

//         if (!Array.isArray(shot_lists) || shot_lists.length === 0) {
//             throw new Error('generateImagePrompts 缺少 shot_lists');
//         }

//         let template = await loadPrompt("image_prompt.md");

//         const rolesStr = stringifyForPrompt(roles);
//         const sceneStr = stringifyForPrompt(scene_detail);
//         const visualBibleStr = stringifyForPrompt(visual_bible);

//         const tasks = shot_lists.map(async (currentShot, index) => {
//             try {
//                 console.log(`  🖼️ [关键帧 ${index + 1}/${shot_lists.length}] 生成中...`);

//                 const previousShot = getPreviousShot(shot_lists, index);
//                 const nextShot = getNextShot(shot_lists, index);

//                 const prompt = template
//                     .replaceAll("{{current_shot}}", stringifyForPrompt(currentShot))
//                     .replaceAll("{{previous_shot}}", stringifyForPrompt(previousShot))
//                     .replaceAll("{{next_shot}}", stringifyForPrompt(nextShot))
//                     .replaceAll("{{roles}}", rolesStr)
//                     .replaceAll("{{scene_detail}}", sceneStr)
//                     .replaceAll("{{visual_bible}}", visualBibleStr)
//                     .replaceAll("{{style}}", style || '');

//                 const res = await llm.invoke(prompt);
//                 const content = res.content.trim();
//                 const json = safeJsonParse(content, `generateImagePrompts[${index + 1}]`);

//                 if (!json.startFramePrompt || !json.endFramePrompt) {
//                     throw new Error(`第${index + 1}个关键帧结果缺少 startFramePrompt 或 endFramePrompt`);
//                 }

//                 return {
//                     shot_id: json.shot_id || currentShot.shot_id || index + 1,
//                     startFramePrompt: json.startFramePrompt,
//                     endFramePrompt: json.endFramePrompt
//                 };
//             } catch (error) {
//                 console.error(`  ❌ 关键帧 ${index + 1} 生成失败:`, error.message);
//                 throw error;
//             }
//         });

//         const keyframePromptList = await Promise.all(tasks);

//         console.log('✅ 所有首尾帧关键帧提示词生成完成');
//         return keyframePromptList;
//     } catch (error) {
//         console.error('❌ 生成关键帧提示词失败:', error.message);
//         throw error;
//     }
// };

//修改：生成连续关键帧链提示词（从 keyframe_chain.md 读取）
exports.generateKeyframeChainPrompts = async (shotScript, style) => {
    try {
        console.log('\n🖼️ [generateKeyframeChainPrompts] 开始生成连续关键帧链提示词');

        const { visual_bible, roles, scene_detail, shot_lists } = shotScript || {};

        if (!Array.isArray(shot_lists) || shot_lists.length === 0) {
            throw new Error('generateKeyframeChainPrompts 缺少 shot_lists');
        }

        let template = await loadPrompt("keyframe_chain.md");

        const prompt = template
            .replaceAll("{{shot_lists}}", stringifyForPrompt(shot_lists))
            .replaceAll("{{roles}}", stringifyForPrompt(roles))
            .replaceAll("{{scene_detail}}", stringifyForPrompt(scene_detail))
            .replaceAll("{{visual_bible}}", stringifyForPrompt(visual_bible))
            .replaceAll("{{style}}", style || '');

        const res = await llm.invoke(prompt);
        const content = res.content.trim();
        const json = safeJsonParse(content, 'generateKeyframeChainPrompts');

        if (!json.keyframe_global_prompt) {
            throw new Error('关键帧链结果缺少 keyframe_global_prompt');
        }
        if (!Array.isArray(json.keyframes) || json.keyframes.length === 0) {
            throw new Error('关键帧链结果缺少 keyframes 数组');
        }
        if (!Array.isArray(json.clip_pairs) || json.clip_pairs.length === 0) {
            throw new Error('关键帧链结果缺少 clip_pairs 数组');
        }

        if (json.keyframes.length !== shot_lists.length + 1) {
            throw new Error(`关键帧数量错误：应为 ${shot_lists.length + 1}，实际为 ${json.keyframes.length}`);
        }

        if (json.clip_pairs.length !== shot_lists.length) {
            throw new Error(`视频片段数量错误：应为 ${shot_lists.length}，实际为 ${json.clip_pairs.length}`);
        }

        console.log('✅ 连续关键帧链提示词生成完成');
        return json;
    } catch (error) {
        console.error('❌ 生成连续关键帧链提示词失败:', error.message);
        throw error;
    }
};

// ------------------------------
// 4. 生成每个分镜的视频提示词
// 输入：imagePromptList = [prompt1, prompt2, prompt3...]
// 输出：videoPromptList = [prompt1-2, prompt2-3...]
// 并发生成所有视频提示词
// ------------------------------
// exports.generateVideoPrompts = async (shotScript, keyframePromptList, style) => {
//     try {
//         console.log('\n🎥 [generateVideoPrompts] 开始生成视频提示词');

//         const { visual_bible, roles, scene_detail, shot_lists } = shotScript || {};

//         if (!Array.isArray(shot_lists) || shot_lists.length === 0) {
//             throw new Error('generateVideoPrompts 缺少 shot_lists');
//         }

//         if (!Array.isArray(keyframePromptList) || keyframePromptList.length === 0) {
//             throw new Error('generateVideoPrompts 缺少 keyframePromptList');
//         }

//         let template = await loadPrompt("video_prompt.md");

//         const rolesStr = stringifyForPrompt(roles);
//         const sceneStr = stringifyForPrompt(scene_detail);
//         const visualBibleStr = stringifyForPrompt(visual_bible);

//         const tasks = shot_lists.map(async (currentShot, index) => {
//             try {
//                 const keyframe = keyframePromptList[index];
//                 if (!keyframe) {
//                     throw new Error(`找不到第${index + 1}个分镜对应的关键帧提示词`);
//                 }

//                 console.log(`  🎥 [视频提示词 ${index + 1}/${shot_lists.length}] 生成中...`);

//                 const prompt = template
//                     .replaceAll("{{current_shot}}", stringifyForPrompt(currentShot))
//                     .replaceAll("{{startFramePrompt}}", keyframe.startFramePrompt || '')
//                     .replaceAll("{{endFramePrompt}}", keyframe.endFramePrompt || '')
//                     .replaceAll("{{roles}}", rolesStr)
//                     .replaceAll("{{scene_detail}}", sceneStr)
//                     .replaceAll("{{visual_bible}}", visualBibleStr)
//                     .replaceAll("{{style}}", style || '');

//                 const res = await llm.invoke(prompt);
//                 const content = res.content.trim();
//                 const json = safeJsonParse(content, `generateVideoPrompts[${index + 1}]`);

//                 if (!json.videoPrompt) {
//                     throw new Error(`第${index + 1}个视频提示词缺少 videoPrompt 字段`);
//                 }

//                 return {
//                     shot_id: json.shot_id || currentShot.shot_id || keyframe.shot_id || index + 1,
//                     videoPrompt: json.videoPrompt
//                 };
//             } catch (error) {
//                 console.error(`  ❌ 视频提示词 ${index + 1} 生成失败:`, error.message);
//                 throw error;
//             }
//         });

//         const videoPromptList = await Promise.all(tasks);

//         console.log('✅ 所有视频提示词生成完成');
//         return videoPromptList;
//     } catch (error) {
//         console.error('❌ 生成视频提示词失败:', error.message);
//         throw error;
//     }
// };

// 4. 生成每个分镜的视频提示词（从 video_prompt.md 读取）
// 输入：keyframeChainResult = { keyframe_global_prompt, keyframes: [], clip_pairs: [] }
// 输出：videoPromptList = [ { shot_id, start_frame_id, end_frame_id, videoPrompt } ]
// 并发生成所有视频提示词
exports.generateVideoPrompts = async (shotScript, keyframeChain, style) => {
    const { visual_bible, roles, scene_detail, shot_lists } = shotScript || {};
    const { keyframes, clip_pairs } = keyframeChain || {};

    let template = await loadPrompt("video_prompt.md");

    const tasks = clip_pairs.map(async (clipPair, index) => {
        const currentShot = shot_lists.find(s => Number(s.shot_id) === Number(clipPair.shot_id));
        const startKeyframe = keyframes.find(f => Number(f.frame_id) === Number(clipPair.start_frame_id));
        const endKeyframe = keyframes.find(f => Number(f.frame_id) === Number(clipPair.end_frame_id));

        if (!currentShot) throw new Error(`找不到 shot_id=${clipPair.shot_id}`);
        if (!startKeyframe) throw new Error(`找不到 start_frame_id=${clipPair.start_frame_id}`);
        if (!endKeyframe) throw new Error(`找不到 end_frame_id=${clipPair.end_frame_id}`);

        const prompt = template
            .replaceAll('{{clip_pair}}', stringifyForPrompt(clipPair))
            .replaceAll('{{current_shot}}', stringifyForPrompt(currentShot))
            .replaceAll('{{start_keyframe}}', stringifyForPrompt(startKeyframe))
            .replaceAll('{{end_keyframe}}', stringifyForPrompt(endKeyframe))
            .replaceAll('{{roles}}', stringifyForPrompt(roles))
            .replaceAll('{{scene_detail}}', stringifyForPrompt(scene_detail))
            .replaceAll('{{visual_bible}}', stringifyForPrompt(visual_bible))
            .replaceAll('{{style}}', style || '');

        const res = await llm.invoke(prompt);
        const json = safeJsonParse(res.content.trim(), `generateVideoPrompts[${index + 1}]`);

        if (!json.videoPrompt) {
            throw new Error(`clip_${clipPair.clip_id} 缺少 videoPrompt`);
        }

        return {
            clip_id: json.clip_id || clipPair.clip_id || index + 1,
            shot_id: json.shot_id || clipPair.shot_id,
            start_frame_id: json.start_frame_id || clipPair.start_frame_id,
            end_frame_id: json.end_frame_id || clipPair.end_frame_id,
            duration: clipPair.duration || currentShot.duration || 5,
            videoPrompt: json.videoPrompt
        };
    });

    return Promise.all(tasks);
};
