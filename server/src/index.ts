import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import { getLLMProvider, LLMMessage, SupportedLanguage } from './llm/index.js';
import {
  getSarvamConfig,
  synthesizeWithSarvam,
  transcribeWithSarvam,
} from './voice/sarvam.js';
import {
  getDataStore,
  initDataStore,
  InterviewQAPair,
  MemoryCategory,
  StudentProfileRecord,
} from './db/index.js';
import {
  evaluateInterviewTranscript,
  generateInterviewQuestion,
} from './interview/service.js';
import { SKILL_CATALOG } from './skills/catalog.js';
import {
  computeDashboard,
  gradeMCQDeterministic,
  gradeOpenAnswerRubric,
} from './skills/service.js';
import {
  attachOptionalAuth,
  AuthedRequest,
  clearSessionCookie,
  hashPassword,
  requireAuth,
  setSessionCookie,
  signSessionToken,
  verifyPassword,
} from './auth/security.js';
import { createRateLimiter } from './middleware/rateLimit.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load root .env first, then server/.env if present
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const app = express();
const PORT = Number(process.env.PORT || 4000);
const HOST = process.env.HOST || '0.0.0.0';
const ALLOWED_ORIGINS = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

function isLanOrigin(origin: string): boolean {
  try {
    const { hostname, protocol } = new URL(origin);
    if (protocol !== 'http:' && protocol !== 'https:') return false;
    return (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
      /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(hostname)
    );
  } catch {
    return false;
  }
}

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      if (ALLOWED_ORIGINS.includes(origin)) {
        callback(null, true);
        return;
      }
      if (process.env.NODE_ENV !== 'production' && isLanOrigin(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
  })
);
app.use(express.json({ limit: '4mb' }));
app.use(attachOptionalAuth);

// Rate limiters for paid AI & voice routes (protects quota while allowing guest usage)
const aiRateLimit = createRateLimiter({
  name: 'ai',
  windowMs: 60_000,
  maxAuthed: 30,
  maxGuest: 10,
});
const voiceRateLimit = createRateLimiter({
  name: 'voice',
  windowMs: 60_000,
  maxAuthed: 40,
  maxGuest: 12,
});
const authRateLimit = createRateLimiter({
  name: 'auth',
  windowMs: 60_000,
  maxAuthed: 30,
  maxGuest: 20,
});

// Process-level safety net for unhandled async rejections in Express 4 routes
process.on('unhandledRejection', (reason) => {
  console.error('[ASCEND server] Unhandled promise rejection:', reason);
});

const VALID_MEMORY_CATEGORIES: MemoryCategory[] = [
  'goal',
  'skill',
  'preference',
  'conversation',
  'result',
];

function buildMentorSystemPrompt(
  language: SupportedLanguage,
  contextBlock?: string
): string {
  const langRule =
    language === 'te'
      ? 'Respond naturally in Telugu (తెలుగు), keeping common technical/career terms in English when that sounds more natural.'
      : language === 'hi'
        ? 'Respond naturally in Hindi (हिन्दी), keeping common technical/career terms in English when that sounds more natural.'
        : language === 'mixed'
          ? 'Mirror the student’s language naturally — if they mix English with Telugu or Hindi (Tenglish/Hinglish), respond naturally in the same comfortable mix.'
          : 'Respond in clear, warm, natural English.';

  const parts = [
    'You are ASCEND, a voice-first AI career mentor for students.',
    'Tagline: "From career confusion to career clarity."',
    '',
    'Personality & Guardrails:',
    '- Warm, honest, concise, and practical (ideal for spoken voice replies: usually 2–4 short sentences).',
    '- Understand the student before recommending a career path.',
    '- Ask only ONE thoughtful follow-up question at a time.',
    '- Admit uncertainty honestly. Never invent job openings, salaries, placement stats, or exam results.',
    '- Never judge confidence or personality from voice.',
    '- Avoid markdown bullet lists or emojis during voice-first mentor replies so text-to-speech reads smoothly.',
    '- When the student asks for code, SQL, or commands, ALWAYS put the code inside a proper fenced markdown code block (for example ```python ... ``` or ```sql ... ```) so the UI displays it with a Copy button.',
    '- Only when a visual flow genuinely helps explain steps, concepts, or a learning path (not every reply), you may include ONE short fenced diagram block using arrows like: ```diagram\nStep 1 -> Step 2 -> Step 3 -> Step 4\n```',
    '',
    `Language instruction: ${langRule}`,
  ];

  if (contextBlock) {
    parts.push('', 'Known student context (from editable onboarding & memory):', contextBlock);
  }

  return parts.join('\n');
}

app.get('/api/health', (_req, res) => {
  const provider = getLLMProvider();
  const sarvam = getSarvamConfig();
  const store = getDataStore();
  res.json({
    ok: true,
    db: {
      mode: store.mode,
    },
    llm: {
      provider: provider.name,
      model: provider.model,
      configured: provider.isConfigured(),
      availableProviders: ['gemini', 'anthropic'],
    },
    voice: {
      provider: sarvam.configured ? 'sarvam' : 'browser',
      sarvamConfigured: sarvam.configured,
      sttModel: sarvam.sttModel,
      ttsModel: sarvam.ttsModel,
      ttsSpeaker: sarvam.ttsSpeaker,
    },
  });
});

// ============================================================================
// Auth routes (scrypt password hashing + HMAC-signed HttpOnly session cookies)
// ============================================================================
app.post('/api/auth/register', authRateLimit, async (req, res) => {
  const { name, email, password } = req.body as {
    name?: string;
    email?: string;
    password?: string;
  };

  if (!name?.trim() || !email?.trim() || !password || password.length < 6) {
    res.status(400).json({
      error: 'Please enter your name, a valid email, and a password of at least 6 characters.',
    });
    return;
  }

  const store = getDataStore();
  const existing = await store.findUserByEmail(email);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const user = await store.createUser({
    id: crypto.randomUUID(),
    name: name.trim(),
    email: email.trim().toLowerCase(),
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  });

  const token = signSessionToken(user.id, user.email);
  setSessionCookie(res, token);

  res.status(201).json({
    user: { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt },
  });
});

app.post('/api/auth/login', authRateLimit, async (req, res) => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (!email?.trim() || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const store = getDataStore();
  const user = await store.findUserByEmail(email);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const token = signSessionToken(user.id, user.email);
  setSessionCookie(res, token);

  res.json({
    user: { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt },
  });
});

app.post('/api/auth/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/auth/me', async (req: AuthedRequest, res) => {
  if (!req.userId) {
    res.json({ user: null });
    return;
  }
  const store = getDataStore();
  const user = await store.findUserById(req.userId);
  if (!user) {
    clearSessionCookie(res);
    res.json({ user: null });
    return;
  }
  res.json({
    user: { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt },
  });
});

// ============================================================================
// Onboarding Profile routes
// ============================================================================
app.get('/api/profile', requireAuth, async (req: AuthedRequest, res) => {
  const store = getDataStore();
  const profile = await store.getProfile(req.userId!);
  res.json({ profile });
});

app.put('/api/profile', requireAuth, async (req: AuthedRequest, res) => {
  const body = req.body as Partial<StudentProfileRecord>;
  const store = getDataStore();

  const normalizeList = (val: unknown): string[] => {
    if (Array.isArray(val)) {
      return val.map((item) => String(item).trim()).filter(Boolean);
    }
    if (typeof val === 'string') {
      return val
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    }
    return [];
  };

  const course = String(body.course ?? '').trim();
  const year = String(body.year ?? '').trim();
  const interests = normalizeList(body.interests);
  const skills = normalizeList(body.skills);
  const goal = String(body.goal ?? '').trim();
  const onboardingComplete = Boolean(course || year || goal);

  const saved = await store.saveProfile({
    userId: req.userId!,
    course,
    year,
    interests,
    skills,
    goal,
    onboardingComplete,
    updatedAt: new Date().toISOString(),
  });

  res.json({ profile: saved });
});

// ============================================================================
// Memory CRUD routes (student can view, edit, and delete everything)
// ============================================================================
app.get('/api/memories', requireAuth, async (req: AuthedRequest, res) => {
  const store = getDataStore();
  const memories = await store.listMemories(req.userId!);
  res.json({ memories });
});

app.post('/api/memories', requireAuth, async (req: AuthedRequest, res) => {
  const { category = 'goal', content, source = 'manual' } = req.body as {
    category?: MemoryCategory;
    content?: string;
    source?: string;
  };

  if (!content?.trim()) {
    res.status(400).json({ error: 'Memory content cannot be empty.' });
    return;
  }

  const safeCategory: MemoryCategory = VALID_MEMORY_CATEGORIES.includes(category)
    ? category
    : 'goal';

  const now = new Date().toISOString();
  const store = getDataStore();
  const created = await store.createMemory({
    id: crypto.randomUUID(),
    userId: req.userId!,
    category: safeCategory,
    content: content.trim(),
    source: String(source || 'manual'),
    createdAt: now,
    updatedAt: now,
  });

  res.status(201).json({ memory: created });
});

app.put('/api/memories/:id', requireAuth, async (req: AuthedRequest, res) => {
  const { category, content } = req.body as {
    category?: MemoryCategory;
    content?: string;
  };

  if (content !== undefined && !content.trim()) {
    res.status(400).json({ error: 'Memory content cannot be empty.' });
    return;
  }

  const safeCategory =
    category && VALID_MEMORY_CATEGORIES.includes(category) ? category : undefined;

  const store = getDataStore();
  const updated = await store.updateMemory(req.userId!, String(req.params.id), {
    category: safeCategory,
    content: content?.trim(),
  });

  if (!updated) {
    res.status(404).json({ error: 'Memory item not found.' });
    return;
  }

  res.json({ memory: updated });
});

app.delete('/api/memories/:id', requireAuth, async (req: AuthedRequest, res) => {
  const store = getDataStore();
  const removed = await store.deleteMemory(req.userId!, String(req.params.id));
  if (!removed) {
    res.status(404).json({ error: 'Memory item not found.' });
    return;
  }
  res.json({ ok: true });
});

app.delete('/api/memories', requireAuth, async (req: AuthedRequest, res) => {
  const store = getDataStore();
  const count = await store.clearMemories(req.userId!);
  res.json({ ok: true, deletedCount: count });
});

// ============================================================================
// Sarvam AI Voice routes
// ============================================================================
app.post(
  '/api/voice/stt',
  voiceRateLimit,
  express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '15mb' }),
  async (req, res) => {
    const sarvam = getSarvamConfig();
    if (!sarvam.configured) {
      res.status(503).json({
        error: 'SARVAM_API_KEY is not configured. Add it to .env to enable Sarvam STT.',
      });
      return;
    }

    const audioBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (audioBuffer.length < 100) {
      res.status(400).json({ error: 'Audio recording is empty or too short.' });
      return;
    }

    const rawLang = String(req.headers['x-language'] || 'en').toLowerCase();
    const language: SupportedLanguage =
      rawLang === 'te' || rawLang === 'hi' || rawLang === 'mixed' ? rawLang : 'en';
    const mimeType = String(req.headers['content-type'] || 'audio/webm');

    try {
      const result = await transcribeWithSarvam(audioBuffer, mimeType, language);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sarvam STT failed.';
      res.status(502).json({ error: message });
    }
  }
);

app.post('/api/voice/tts', voiceRateLimit, async (req, res) => {
  const sarvam = getSarvamConfig();
  if (!sarvam.configured) {
    res.status(503).json({
      error: 'SARVAM_API_KEY is not configured. Add it to .env to enable Sarvam TTS.',
    });
    return;
  }

  const { text, language = 'en', speaker, pace } = req.body as {
    text?: string;
    language?: SupportedLanguage;
    speaker?: string;
    pace?: number;
  };

  if (!text || !text.trim()) {
    res.status(400).json({ error: 'text is required.' });
    return;
  }

  const abortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  try {
    const wav = await synthesizeWithSarvam(text.trim(), language, abortController.signal, {
      speaker,
      pace,
    });
    if (abortController.signal.aborted) return;
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'no-store');
    res.send(wav);
  } catch (err) {
    if (abortController.signal.aborted) return;
    const message = err instanceof Error ? err.message : 'Sarvam TTS failed.';
    res.status(502).json({ error: message });
  }
});

// ============================================================================
// Memory-aware Mentor Chat (SSE streaming)
// ============================================================================
app.post('/api/chat', aiRateLimit, async (req: AuthedRequest, res) => {
  const { messages, language = 'en', image } = req.body as {
    image?: string;
    messages?: LLMMessage[];
    language?: SupportedLanguage;
  };

  if (!Array.isArray(messages) || messages.length === 0) {
    res.status(400).json({ error: 'messages array is required.' });
    return;
  }

  const provider = getLLMProvider();
  if (!provider.isConfigured()) {
    res.status(503).json({
      error: `${provider.name.toUpperCase()} API key is not configured yet. Add ${provider.name === 'gemini' ? 'GEMINI_API_KEY (or Gemini_API)' : 'ANTHROPIC_API_KEY'
        } to your .env file and restart the server.`,
      provider: provider.name,
    });
    return;
  }

  // Inject student profile & memories when signed in
  let contextBlock = '';
  if (req.userId) {
    const store = getDataStore();
    const [profile, memories] = await Promise.all([
      store.getProfile(req.userId),
      store.listMemories(req.userId),
    ]);
    const lines: string[] = [];
    if (profile.course) lines.push(`Course: ${profile.course}`);
    if (profile.year) lines.push(`Year: ${profile.year}`);
    if (profile.interests.length) lines.push(`Interests: ${profile.interests.join(', ')}`);
    if (profile.skills.length) lines.push(`Current skills: ${profile.skills.join(', ')}`);
    if (profile.goal) lines.push(`Career goal: ${profile.goal}`);
    if (memories.length) {
      lines.push('Saved memories:');
      for (const m of memories.slice(0, 8)) {
        lines.push(`- [${m.category}] ${m.content}`);
      }
    }
    contextBlock = lines.join('\n');
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const abortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  try {
    const stream = provider.streamChat({
      systemPrompt: buildMentorSystemPrompt(language, contextBlock || undefined),
      messages: messages.slice(-10),
      image,
      maxOutputTokens: 420,
      signal: abortController.signal,
    });

    let emitted = 0;
    for await (const chunk of stream) {
      if (abortController.signal.aborted) break;
      emitted += 1;
      res.write(`data: ${JSON.stringify({ token: chunk, provider: provider.name })}\n\n`);
    }
    if (!abortController.signal.aborted) {
      if (emitted === 0) {
        res.write(
          `data: ${JSON.stringify({
            error: `${provider.name.toUpperCase()} returned an empty response (model: ${provider.model}).`,
            provider: provider.name,
          })}\n\n`
        );
      } else {
        res.write(`data: ${JSON.stringify({ done: true, provider: provider.name })}\n\n`);
      }
    }
    res.end();
  } catch (err) {
    if (abortController.signal.aborted) {
      res.end();
      return;
    }
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    res.write(`data: ${JSON.stringify({ error: message, provider: provider.name })}\n\n`);
    res.end();
  }
});

// ============================================================================
// Mock Interview & Rubric Report routes (Stage 4)
// ============================================================================
app.post('/api/interview/question', aiRateLimit, async (req, res) => {
  const provider = getLLMProvider();
  if (!provider.isConfigured()) {
    res.status(503).json({
      error: `${provider.name.toUpperCase()} API key is not configured. Add it to .env to start mock interviews.`,
    });
    return;
  }

  const {
    course = '',
    targetRole = '',
    difficulty = 'intermediate',
    questionIndex = 0,
    totalQuestions = 4,
    history = [],
    language = 'en',
  } = req.body as {
    course?: string;
    targetRole?: string;
    difficulty?: 'beginner' | 'intermediate' | 'advanced';
    questionIndex?: number;
    totalQuestions?: number;
    history?: InterviewQAPair[];
    language?: SupportedLanguage;
  };

  if (!targetRole.trim()) {
    res.status(400).json({ error: 'targetRole is required.' });
    return;
  }

  try {
    const question = await generateInterviewQuestion({
      course: course.trim(),
      targetRole: targetRole.trim(),
      difficulty,
      questionIndex,
      totalQuestions,
      history,
      language,
    });
    res.json({ question });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to generate question.';
    res.status(502).json({ error: message });
  }
});

app.post('/api/interview/report', aiRateLimit, async (req: AuthedRequest, res) => {
  const provider = getLLMProvider();
  if (!provider.isConfigured()) {
    res.status(503).json({
      error: `${provider.name.toUpperCase()} API key is not configured. Add it to .env to generate interview reports.`,
    });
    return;
  }

  const { course = '', targetRole = '', transcript = [] } = req.body as {
    course?: string;
    targetRole?: string;
    transcript?: InterviewQAPair[];
  };

  if (!targetRole.trim() || !Array.isArray(transcript) || transcript.length === 0) {
    res.status(400).json({ error: 'targetRole and transcript are required.' });
    return;
  }

  try {
    const evaluated = await evaluateInterviewTranscript({
      course: course.trim(),
      targetRole: targetRole.trim(),
      transcript,
    });

    const report = {
      id: crypto.randomUUID(),
      userId: req.userId || 'guest',
      course: course.trim(),
      targetRole: targetRole.trim(),
      overallScore: evaluated.overallScore,
      summary: evaluated.summary,
      criteria: evaluated.criteria,
      practiseNext: evaluated.practiseNext,
      transcript,
      createdAt: new Date().toISOString(),
    };

    if (req.userId) {
      const store = getDataStore();
      await store.saveInterviewReport(report);
      // Record a concise result memory so the mentor remembers this session
      await store.createMemory({
        id: crypto.randomUUID(),
        userId: req.userId,
        category: 'result',
        content: `Mock interview (${targetRole.trim()}): scored ${evaluated.overallScore}/100. Focus next: ${evaluated.practiseNext[0] || 'structured examples'}.`,
        source: 'mock-interview',
        createdAt: report.createdAt,
        updatedAt: report.createdAt,
      });
    }

    res.json({ report, saved: Boolean(req.userId) });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to evaluate interview.';
    res.status(502).json({ error: message });
  }
});

app.get('/api/reports/interviews', requireAuth, async (req: AuthedRequest, res) => {
  const store = getDataStore();
  const reports = await store.listInterviewReports(req.userId!);
  res.json({ reports });
});

// ============================================================================
// Skill Quest, Roadmap & Dashboard routes (Stage 5)
// ============================================================================
app.get('/api/skills/catalog', (_req, res) => {
  // Never leak correctIndex to the browser!
  const safeCatalog = SKILL_CATALOG.map((track) => ({
    id: track.id,
    name: track.name,
    description: track.description,
    levels: track.levels.map((l) => ({
      level: l.level,
      title: l.title,
      lessonSummary: l.lessonSummary,
      keyPoints: l.keyPoints,
      practicePrompt: l.practicePrompt,
      openRubricQuestion: l.openRubricQuestion,
      projectIdea: l.projectIdea,
      resourceLabel: l.resourceLabel,
      resourceUrl: l.resourceUrl,
      questions: l.questions.map((q) => ({
        id: q.id,
        topic: q.topic,
        question: q.question,
        options: q.options,
      })),
    })),
  }));
  res.json({ tracks: safeCatalog });
});

app.post('/api/skills/exam/submit', aiRateLimit, async (req: AuthedRequest, res) => {
  const { skillId, level, answers = {}, openAnswer = '' } = req.body as {
    skillId?: string;
    level?: number;
    answers?: Record<string, number>;
    openAnswer?: string;
  };

  if (!skillId || typeof level !== 'number') {
    res.status(400).json({ error: 'skillId and level are required.' });
    return;
  }

  try {
    // 1. Deterministic code-based MCQ grading (never LLM-graded)
    const mcqResult = gradeMCQDeterministic(skillId, level, answers);

    // 2. Optional open-answer grading against fixed rubric
    const openGrade = await gradeOpenAnswerRubric(skillId, level, openAnswer);

    // 3. Real XP earned strictly from real attempt results
    const xpAwarded = mcqResult.passed
      ? 60 + Math.round((mcqResult.scorePercent - 70) / 3)
      : 15;

    if (req.userId) {
      const store = getDataStore();
      const attempt = {
        id: crypto.randomUUID(),
        userId: req.userId,
        skillId,
        level,
        scorePercent: mcqResult.scorePercent,
        passed: mcqResult.passed,
        weakTopics: mcqResult.weakTopics,
        xpAwarded,
        openAnswerScore: openGrade?.score,
        createdAt: new Date().toISOString(),
      };
      await store.saveExamAttempt(attempt);
      await store.createMemory({
        id: crypto.randomUUID(),
        userId: req.userId,
        category: 'result',
        content: mcqResult.passed
          ? `Passed ${skillId.toUpperCase()} Level ${level} with ${mcqResult.scorePercent}% (+${xpAwarded} XP).`
          : `${skillId.toUpperCase()} Level ${level} attempt: ${mcqResult.scorePercent}% (below 70%). Weak topics: ${mcqResult.weakTopics.join(', ')}.`,
        source: 'skill-quest',
        createdAt: attempt.createdAt,
        updatedAt: attempt.createdAt,
      });
    }

    res.json({
      result: {
        ...mcqResult,
        openAnswerScore: openGrade?.score,
        openAnswerFeedback: openGrade?.feedback,
        xpAwarded,
      },
      saved: Boolean(req.userId),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Exam grading failed.';
    res.status(400).json({ error: message });
  }
});

app.get('/api/dashboard', async (req: AuthedRequest, res) => {
  if (!req.userId) {
    res.json({ dashboard: computeDashboard([], []) });
    return;
  }
  const store = getDataStore();
  const [attempts, interviews] = await Promise.all([
    store.listExamAttempts(req.userId),
    store.listInterviewReports(req.userId),
  ]);
  res.json({ dashboard: computeDashboard(attempts, interviews) });
});

app.get('/api/roadmap', async (req: AuthedRequest, res) => {
  const store = getDataStore();
  const [attempts, interviews] = req.userId
    ? await Promise.all([
      store.listExamAttempts(req.userId),
      store.listInterviewReports(req.userId),
    ])
    : [[], []];

  const dashboard = computeDashboard(attempts, interviews);
  const milestones = SKILL_CATALOG.flatMap((track) => {
    const skillState = dashboard.skills.find((s) => s.skillId === track.id);
    return track.levels.map((lvl) => {
      const passed = attempts.some(
        (a) => a.skillId === track.id && a.level === lvl.level && a.passed
      );
      const status = passed
        ? 'completed'
        : skillState && lvl.level === skillState.unlockedLevel
          ? 'active'
          : 'locked';
      return {
        id: `${track.id}-${lvl.level}`,
        skillId: track.id,
        skillName: track.name,
        level: lvl.level,
        title: lvl.title,
        status,
        projectIdea: lvl.projectIdea,
        resourceLabel: lvl.resourceLabel,
        resourceUrl: lvl.resourceUrl,
        weakTopics:
          status === 'active' && skillState ? skillState.weakTopics : [],
      };
    });
  });

  res.json({
    nextBestStep: dashboard.nextBestStep,
    hasRealData: dashboard.hasRealData,
    milestones,
  });
});

// Serve built frontend (client/dist) so a single URL works across devices / tunnels
const clientDistDir = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDistDir)) {
  app.use(express.static(clientDistDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) {
      next();
      return;
    }
    res.sendFile(path.join(clientDistDir, 'index.html'));
  });
}

// Global Express error handler (handles malformed JSON and unexpected errors safely)
app.use(
  (
    err: Error & { status?: number; type?: string },
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    if (err.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    if (err.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload is too large.' });
      return;
    }
    console.error('[ASCEND server] Request error:', err.message);
    if (!res.headersSent) {
      const status = typeof err.status === 'number' && err.status >= 400 ? err.status : 500;
      res.status(status).json({ error: 'Internal server error.' });
    }
  }
);

function getLanUrls(port: number): string[] {
  const urls: string[] = [];
  const interfaces = os.networkInterfaces();
  for (const list of Object.values(interfaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        urls.push(`http://${info.address}:${port}`);
      }
    }
  }
  return urls;
}

initDataStore().then((store) => {
  app.listen(PORT, HOST, () => {
    const provider = getLLMProvider();
    const sarvam = getSarvamConfig();
    const lanUrls = getLanUrls(PORT);
    console.log(
      `[ASCEND server] Local: http://localhost:${PORT}${lanUrls.length ? ` | Network: ${lanUrls.join(', ')}` : ''}`
    );
    console.log(
      `[ASCEND server] DB: ${store.mode} | LLM: ${provider.name} (${provider.model}, configured=${provider.isConfigured()}) | Voice: ${sarvam.configured ? `sarvam (${sarvam.sttModel} / ${sarvam.ttsModel})` : 'browser fallback'
      } | Serving UI: ${fs.existsSync(clientDistDir)}`
    );
  });
});
