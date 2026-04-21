const { parentPort, workerData } = require('worker_threads');
const OpenAI = require('openai');

function stripThinkTags(text) {
  return String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function extractJsonObject(text) {
  const cleaned = stripThinkTags(text);
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

function parseStageId(raw, stages) {
  const cleaned = stripThinkTags(raw).toLowerCase().trim();

  const asJson = extractJsonObject(raw);
  if (asJson && typeof asJson.stage_id === 'string') {
    const fromJson = stages.find((s) => s.id.toLowerCase() === asJson.stage_id.toLowerCase());
    if (fromJson) return fromJson.id;
  }

  const exact = stages.find((stage) => stage.id.toLowerCase() === cleaned);
  if (exact) return exact.id;

  const firstLine = cleaned.split(/[\s,.]/)[0];
  const firstLineMatch = stages.find((stage) => stage.id.toLowerCase() === firstLine);
  if (firstLineMatch) return firstLineMatch.id;

  const byName = stages.find((stage) => cleaned === stage.name.toLowerCase());
  if (byName) return byName.id;

  const partialById = stages.find((stage) => cleaned.includes(stage.id.toLowerCase()));
  if (partialById) return partialById.id;

  const partialByName = stages.find((stage) => cleaned.includes(stage.name.toLowerCase()));
  return partialByName ? partialByName.id : null;
}

async function classifyChat(client, model, chat, stages) {
  const stageList = stages
    .map((stage, index) => {
      const lines = [`${index + 1}. id="${stage.id}"  name="${stage.name}"`];
      const desc = String(stage.description || '').trim();
      if (desc) {
        lines.push(`   Description: ${desc}`);
      }
      return lines.join('\n');
    })
    .join('\n');

  const conversation = (chat.recentMessages || [])
    .slice(-10)
    .map((m) => `${m.fromMe ? 'Agent' : 'Customer'}: ${String(m.body || '').replace(/\s+/g, ' ').trim()}`)
    .filter((line) => !line.endsWith(': '))
    .join('\n');

  const systemPrompt = [
    'You are a WhatsApp CRM assistant. Your ONLY job is to classify one chat conversation into exactly one pipeline stage.',
    '',
    'Rules:',
    '- Read the conversation between the Agent (business) and the Customer.',
    '- Choose exactly one stage id from the list below that best describes the current state of the deal.',
    '- When a stage has a Description, use it as the primary signal for what that stage means; otherwise fall back to interpreting the stage name.',
    '- If the conversation is ambiguous or empty, pick the earliest stage in the list.',
    '- Respond with JSON ONLY in this exact shape: {"stage_id": "<id>"}',
    '- Do NOT include any explanation, reasoning, markdown, or extra keys.'
  ].join('\n');

  const userPrompt = [
    `Chat contact: ${chat.name || chat.id}`,
    '',
    'Available stages (use the id field):',
    stageList,
    '',
    'Conversation:',
    conversation || '(no messages)',
    '',
    'Reply with JSON only.'
  ].join('\n');

  const completion = await client.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ],
    temperature: 0,
    max_tokens: 64
  });

  const raw = completion.choices?.[0]?.message?.content || '';
  return parseStageId(raw, stages);
}

async function run() {
  const { deviceId, pipeline, chats, aiSettings } = workerData;

  if (!aiSettings?.apiKey || !aiSettings?.model) {
    parentPort.postMessage({ type: 'error', error: 'AI credentials missing' });
    return;
  }

  if (!pipeline?.stages?.length) {
    parentPort.postMessage({ type: 'error', error: 'Pipeline has no stages' });
    return;
  }

  const client = new OpenAI({
    apiKey: aiSettings.apiKey,
    baseURL: aiSettings.baseURL || undefined
  });

  const results = [];
  let processed = 0;

  for (const chat of chats) {
    try {
      const stageId = await classifyChat(client, aiSettings.model, chat, pipeline.stages);
      results.push({ chatId: chat.id, stageId, error: null });
      parentPort.postMessage({
        type: 'progress',
        processed: ++processed,
        total: chats.length,
        chatId: chat.id,
        chatName: chat.name,
        stageId
      });
    } catch (error) {
      results.push({ chatId: chat.id, stageId: null, error: error.message });
      parentPort.postMessage({
        type: 'progress',
        processed: ++processed,
        total: chats.length,
        chatId: chat.id,
        chatName: chat.name,
        stageId: null,
        error: error.message
      });
    }
  }

  parentPort.postMessage({ type: 'done', deviceId, pipelineId: pipeline.id, results });
}

run().catch((error) => {
  parentPort.postMessage({ type: 'error', error: error.message });
});
