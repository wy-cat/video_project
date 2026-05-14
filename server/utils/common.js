const fs = require('fs').promises;
const path = require('path');


// 读取 prompt 模板
async function loadPrompt(fileName) {
    console.log(`📂 尝试加载 prompt 模板: ${fileName}`);
    
    const baseName = path.parse(fileName).name;
    const candidates = [
        path.join(__dirname, "../prompts", `${baseName}.md`),
        path.join(__dirname, "../prompts", `${baseName}.txt`),
        path.join(__dirname, "../prompts", fileName),
    ];

    for (const filePath of candidates) {
        try {
            return await fs.readFile(filePath, "utf8");
        } catch (error) {
            if (error.code !== 'ENOENT') {
                throw error;
            }
        }
    }

    throw new Error(`Prompt file not found: ${fileName}`);
}

// 工具函数：安全的JSON解析（带详细错误日志）
function safeJsonParse(content, functionName) {
    try {
        return JSON.parse(content);
    } catch (error) {
        console.error(`\n❌ [${functionName}] JSON解析失败`);
        console.error('📋 错误信息:', error.message);
        console.error('📋 错误位置:', error.stack);
        console.error('📋 原始响应内容（前500字符）:');
        console.error(content.substring(0, 500));
        if (content.length > 500) {
            console.error('... (内容过长，已截断)');
        }
        console.error('');
        throw new Error(`${functionName} - JSON解析失败: ${error.message}`);
    }
}


// 转成适合塞进 prompt 的字符串
function stringifyForPrompt(value) {
    if (value === undefined || value === null) {
        return '';
    }

    if (typeof value === 'string') {
        return value;
    }

    try {
        return JSON.stringify(value, null, 2);
    } catch (error) {
        console.error('❌ stringifyForPrompt 失败:', error.message);
        return String(value);
    }
}


// ==============================
// 检查 prompt 中是否还有未替换的 {{xxx}}
// ==============================
function assertNoUnreplacedPlaceholders(prompt, contextName = 'prompt') {
    const matches = prompt.match(/\{\{[^}]+\}\}/g);

    if (matches && matches.length > 0) {
        const unique = [...new Set(matches)];
        throw new Error(`${contextName} 存在未替换的占位符: ${unique.join(', ')}`);
    }
}

// ==============================
// 等待函数
// ==============================
function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// ==============================
// 按 ID 查找
// ==============================
function findByNumberId(list, key, value) {
    if (!Array.isArray(list)) return null;
    return list.find(item => Number(item?.[key]) === Number(value)) || null;
}

module.exports = {
    loadPrompt,
    stringifyForPrompt,
    safeJsonParse,
    assertNoUnreplacedPlaceholders,
    sleep,
    findByNumberId
};