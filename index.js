import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { StateGraph } from "@langchain/langgraph";
import "dotenv/config";


if (!process.env.GOOGLE_API_KEY && !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    console.error("กรุณาตั้งค่า GOOGLE_API_KEY หรือ GOOGLE_APPLICATION_CREDENTIALS ก่อนรัน");
    process.exit(1);
}

async function selectModel() {

    if (process.env.GOOGLE_API_KEY) {
        try {

            const res = await fetchWithTimeout(`https://generativelanguage.googleapis.com/v1beta/models?key=${process.env.GOOGLE_API_KEY}`, {}, LISTMODELS_TIMEOUT);
            if (!res.ok) {
                console.warn(`ไม่สามารถเรียก ListModels: ${res.status} ${res.statusText}`);
                return null;
            }
            const data = await res.json();
            const models = data.models || [];

            let candidate = models.find(m => Array.isArray(m.supportedMethods) && m.supportedMethods.includes('generateContent'));

            if (!candidate) candidate = models.find(m => /chat|bison|gemini/i.test(m.name));
            return candidate ? candidate.name : null;
        } catch (e) {
            console.warn('เกิดข้อผิดพลาดขณะเรียก ListModels:', e.message || e);
            return null;
        }
    }


    console.warn('ไม่มี GOOGLE_API_KEY จึงไม่สามารถเรียก ListModels อัตโนมัติได้ (ใช้ service account หรือกำหนด GOOGLE_API_KEY)');
    return null;
}

const autoModel = await selectModel();
const modelToUse = autoModel ?? 'models/chat-bison-001';
console.log('[info] กำลังใช้โมเดล:', modelToUse);

const llm = new ChatGoogleGenerativeAI({
    model: modelToUse,
    temperature: 0,
});

// Timeout configuration (milliseconds) - can be overridden via CLI flags or environment variables
const cliArgs = process.argv.slice(2);
function getFlagMs(name, envVar, defaultVal) {
    const idx = cliArgs.findIndex(a => a === name);
    if (idx !== -1) {
        const v = cliArgs[idx + 1];
        if (v) return Number(v);
        return defaultVal;
    }
    if (process.env[envVar]) return Number(process.env[envVar]);
    return defaultVal;
}

const LISTMODELS_TIMEOUT = getFlagMs('--list-timeout', 'LISTMODELS_TIMEOUT', 5000);
const INVOKE_TIMEOUT_DEFAULT = getFlagMs('--timeout', 'INVOKE_TIMEOUT', 10000);
const SIMPLE_TIMEOUT_DEFAULT = getFlagMs('--simple-timeout', 'SIMPLE_TIMEOUT', 8000);
const DETAILED_TIMEOUT_DEFAULT = getFlagMs('--detailed-timeout', 'DETAILED_TIMEOUT', 15000);

console.log('[info] timeouts(ms): list=', LISTMODELS_TIMEOUT, 'invoke=', INVOKE_TIMEOUT_DEFAULT, 'simple=', SIMPLE_TIMEOUT_DEFAULT, 'detailed=', DETAILED_TIMEOUT_DEFAULT);


async function fetchWithTimeout(url, options = {}, timeout = 5000) {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeout);
    try {
        const res = await fetch(url, { ...options, signal: controller.signal });
        return res;
    } finally {
        clearTimeout(id);
    }
}

async function invokeWithTimeout(prompt, timeoutMs = INVOKE_TIMEOUT_DEFAULT) {
    const start = Date.now();
    try {
        const p = llm.invoke(prompt);
        const res = await Promise.race([
            p,
            new Promise((_, rej) => setTimeout(() => rej(new Error('LLM invoke timeout')), timeoutMs)),
        ]);
        const took = Date.now() - start;
        console.log(`[debug] LLM ตอบกลับใน ${took}ms`);
        return res;
    } catch (e) {
        const took = Date.now() - start;
        console.warn(`[warn] LLM failed after ${took}ms:`, e.message || e);
        throw e;
    }
}


async function analyzeQuestion(state) {
    const res = await invokeWithTimeout(
        `วิเคราะห์ว่าคำถามนี้ง่ายหรือยาก (ตอบ: ง่าย/ยาก): ${state.question}`,
        INVOKE_TIMEOUT_DEFAULT
    );
    return { intent: res.content };
}

async function answerQuestion(state) {
    const res = await invokeWithTimeout(
        `ตอบคำถามนี้ให้ชัดเจน: ${state.question}`,
        INVOKE_TIMEOUT_DEFAULT
    );
    return { answer: res.content };
}


async function answerSimpleQuestion(state) {
    const res = await invokeWithTimeout(
        `ตอบสั้น ๆ (1-2 ประโยค) และอธิบายด้วยภาษาง่ายๆ: ${state.question}`,
        SIMPLE_TIMEOUT_DEFAULT
    );
    return { answer: res.content };
}


async function answerDetailedQuestion(state) {
    const res = await invokeWithTimeout(
        `ตอบอย่างละเอียด พร้อมเหตุผลหรือขั้นตอน ถ้าเป็นไปได้ให้ยกตัวอย่าง: ${state.question}`,
        DETAILED_TIMEOUT_DEFAULT
    );
    return { answer: res.content };
}


const graph = new StateGraph({
    channels: {
        question: { value: null },
        intent: { value: null },
        answer: { value: null },
    },
});

graph.addNode("analyze", analyzeQuestion);

graph.addNode("generate_simple_answer", async (state) => {

    return await answerSimpleQuestion(state);
});

graph.addNode("generate_detailed_answer", async (state) => {

    return await answerDetailedQuestion(state);
});


graph.addNode("finalize", async (state) => {

    return { answer: state.answer };
});

graph.setEntryPoint("analyze");


graph.addConditionalEdges(
    "analyze",
    (state) => {
        const intent = (state.intent || "").toString().toLowerCase();
        if (intent.includes('ง่าย')) return 'generate_simple_answer';
        if (intent.includes('ยาก')) return 'generate_detailed_answer';
        return 'generate_simple_answer';
    },
    {
        generate_simple_answer: 'generate_simple_answer',
        generate_detailed_answer: 'generate_detailed_answer',
    }
);


graph.addConditionalEdges(
    'generate_simple_answer',
    () => 'finalize',
    { finalize: 'finalize' }
);

graph.addConditionalEdges(
    'generate_detailed_answer',
    () => 'finalize',
    { finalize: 'finalize' }
);

graph.setFinishPoint('finalize');

const app = graph.compile();


const memoryStore = {
    cache: new Map(),
    history: [],
};

async function runQuestion(question) {
    if (!question) throw new Error('question required');
    if (memoryStore.cache.has(question)) {
        console.log('[info] cache hit for question');
        return { answer: memoryStore.cache.get(question), fromCache: true };
    }

    let result;
    try {
        result = await app.invoke({ question });
    } catch (e) {
        console.warn('[warn] app.invoke failed:', e.message || e);
        const recordErr = {
            question,
            answer: null,
            intent: null,
            error: (e && e.message) || String(e),
            model: modelToUse,
            ts: new Date().toISOString(),
        };
        memoryStore.history.push(recordErr);
        return { answer: `ERROR: ${recordErr.error}. ลองเพิ่ม timeout หรือตรวจสอบโมเดล/คีย์`, fromCache: false, record: recordErr };
    }

    const answer = result?.answer ?? null;
    const intent = result?.intent ?? null;

    const record = {
        question,
        answer,
        intent,
        model: modelToUse,
        ts: new Date().toISOString(),
    };
    memoryStore.history.push(record);
    if (answer) memoryStore.cache.set(question, answer);

    return { answer, fromCache: false, record };
}


const sampleQ = "วิธีทำให้ลืมคนเก่า";
const out = await runQuestion(sampleQ);
console.log('[result]', out.answer, out.fromCache ? '(cached)' : '');


const argv = process.argv.slice(2);
function parseArg(name) {
    const idx = argv.findIndex(a => a === name);
    if (idx === -1) return null;
    return argv[idx + 1] || true;
}

if (argv.length) {
    if (argv.includes('--history')) {
        console.log(JSON.stringify(memoryStore.history, null, 2));
        process.exit(0);
    }
    if (argv.includes('--clear-cache')) {
        memoryStore.cache.clear();
        console.log('cache cleared');
        process.exit(0);
    }
    const q = parseArg('--question');
    if (q) {
        const r = await runQuestion(q);
        console.log(r.answer);
        process.exit(0);
    }
}
