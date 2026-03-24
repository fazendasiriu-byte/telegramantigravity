import { Telegraf } from 'telegraf';
import { GoogleGenerativeAI } from '@google/generative-ai';
import dotenv from 'dotenv';
import { message } from 'telegraf/filters';
import fs from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';
import screenshot from 'screenshot-desktop';
import puppeteer from 'puppeteer';
import schedule from 'node-schedule';

dotenv.config();
const execPromise = promisify(exec);

// --- CONFIGURATION ---
const botToken = process.env.TELEGRAM_BOT_TOKEN;
const geminiApiKey = process.env.GEMINI_API_KEY;
const AUTHORIZED_USER_ID = process.env.AUTHORIZED_USER_ID; 
const WORKSPACE_ROOT = 'C:\\Users\\luabr\\.gemini\\antigravity\\scratch';
const REMINDERS_FILE = path.join(WORKSPACE_ROOT, 'reminders.json');

if (!botToken || !geminiApiKey) {
    console.error("❌ Error: Missing API keys in .env!");
    process.exit(1);
}

const genAI = new GoogleGenerativeAI(geminiApiKey);
const bot = new Telegraf(botToken);

// --- BROWSER STATE ---
let browser = null;
let page = null;

async function getBrowserPage() {
    if (!browser) {
        browser = await puppeteer.launch({ 
            headless: false, 
            defaultViewport: { width: 1280, height: 800 },
            args: ['--start-maximized']
        });
        const pages = await browser.pages();
        page = pages[0];
    }
    return page;
}

// --- REMINDER LOGIC ---
let reminders = [];

async function loadReminders() {
    try {
        if (existsSync(REMINDERS_FILE)) {
            const data = await fs.readFile(REMINDERS_FILE, 'utf8');
            reminders = JSON.parse(data);
            // Re-schedule all active reminders on startup
            reminders.forEach(r => {
                const date = new Date(r.time);
                if (date > new Date()) {
                    scheduleReminder(r);
                }
            });
            console.log(`📅 Loaded and scheduled ${reminders.length} reminders.`);
        }
    } catch (err) {
        console.error("Error loading reminders:", err);
    }
}

async function saveReminders() {
    await fs.writeFile(REMINDERS_FILE, JSON.stringify(reminders, null, 2));
}

function scheduleReminder(reminder) {
    schedule.scheduleJob(new Date(reminder.time), async function() {
        if (AUTHORIZED_USER_ID) {
            console.log(`🔔 Triggering reminder: ${reminder.message}`);
            await bot.telegram.sendMessage(AUTHORIZED_USER_ID, `🔔 **REMINDER**: ${reminder.message}`);
            // Remove from list after trigger
            reminders = reminders.filter(r => r.id !== reminder.id);
            await saveReminders();
        }
    });
}

// --- TOOL DEFINITIONS ---
const tools = [
  {
    functionDeclarations: [
      {
        name: "set_reminder",
        description: "Schedule a push-notification reminder at a specific time (ISO string). Example: '2026-03-24T15:00:00Z'. Ensure you convert relative times like 'in 5 minutes' to absolute ISO times.",
        parameters: { 
            type: "OBJECT", 
            properties: { 
                time: { type: "STRING", description: "The absolute ISO string for the reminder." },
                message: { type: "STRING", description: "The reminder text." }
            }, 
            required: ["time", "message"] 
        },
      },
      {
        name: "list_reminders",
        description: "Show all currently scheduled reminders.",
        parameters: { type: "OBJECT", properties: {} },
      },
      {
        name: "take_screenshot",
        description: "Capture the current screen. Use to VERIFY actions.",
        parameters: { type: "OBJECT", properties: {} },
      },
      {
        name: "browser_open",
        description: "Navigate to a URL.",
        parameters: { type: "OBJECT", properties: { url: { type: "STRING" } }, required: ["url"] },
      },
      {
        name: "browser_click",
        description: "Click an element.",
        parameters: { type: "OBJECT", properties: { selector: { type: "STRING" } }, required: ["selector"] },
      },
      {
        name: "browser_type",
        description: "Type text into an input field.",
        parameters: { type: "OBJECT", properties: { selector: { type: "STRING" }, text: { type: "STRING" } }, required: ["selector", "text"] },
      },
      {
        name: "browser_scroll",
        description: "Scroll the page up or down.",
        parameters: { type: "OBJECT", properties: { direction: { type: "STRING", enum: ["up", "down"] } }, required: ["direction"] },
      },
      {
        name: "run_terminal_command",
        description: "Run a shell command on the host system.",
        parameters: { type: "OBJECT", properties: { command: { type: "STRING" } }, required: ["command"] },
      },
      {
        name: "manage_files",
        description: "Read, write, or list files.",
        parameters: { 
            type: "OBJECT", 
            properties: { 
                action: { type: "STRING", enum: ["read", "write", "list"] },
                path: { type: "STRING" },
                content: { type: "STRING" }
            }, 
            required: ["action", "path"] 
        },
      }
    ],
  },
];

// --- TOOL IMPLEMENTATIONS ---
async function handleToolCall(name, args, ctx) {
    try {
        switch (name) {
            case "set_reminder": {
                const newReminder = {
                    id: Date.now(),
                    time: args.time,
                    message: args.message
                };
                reminders.push(newReminder);
                await saveReminders();
                scheduleReminder(newReminder);
                return { status: "Success", message: `Reminder set for ${args.time}` };
            }
            case "list_reminders": {
                return { reminders: reminders.map(r => `[${r.time}] ${r.message}`).join('\n') || "No reminders set." };
            }
            case "take_screenshot": {
                const img = await screenshot();
                await ctx.replyWithPhoto({ source: img }, { caption: "Screen preview." });
                return { status: "Success", inline_image: img.toString('base64') };
            }
            case "browser_open": {
                const p = await getBrowserPage();
                await p.goto(args.url, { waitUntil: 'networkidle2' });
                return { status: "Success" };
            }
            case "browser_click": {
                const p = await getBrowserPage();
                await p.waitForSelector(args.selector, { timeout: 10000 });
                await p.click(args.selector);
                return { status: "Success" };
            }
            case "browser_type": {
                const p = await getBrowserPage();
                await p.waitForSelector(args.selector, { timeout: 10000 });
                await p.type(args.selector, args.text, { delay: 50 });
                return { status: "Success" };
            }
            case "browser_scroll": {
                const p = await getBrowserPage();
                await p.evaluate((dir) => window.scrollBy(0, dir === 'down' ? 500 : -500), args.direction);
                return { status: "Success" };
            }
            case "run_terminal_command": {
                const { stdout, stderr } = await execPromise(args.command);
                return { output: stdout || stderr || "Done" };
            }
            case "manage_files": {
                const fullPath = path.join(WORKSPACE_ROOT, args.path);
                if (args.action === "list") {
                    const items = await fs.readdir(fullPath, { withFileTypes: true });
                    return { content: items.map(i => `${i.isDirectory() ? '[D]' : '[F]'} ${i.name}`).join('\n') };
                } else if (args.action === "read") {
                    return { content: await fs.readFile(fullPath, 'utf8') };
                } else if (args.action === "write") {
                    await fs.writeFile(fullPath, args.content, 'utf8');
                    return { status: "Written" };
                }
            }
        }
    } catch (err) {
        return { error: err.message };
    }
}

// --- AGENT CORE ---
const model = genAI.getGenerativeModel({ 
    model: "gemini-2.5-flash", 
    tools: tools,
    systemInstruction: `You are an autonomous assistant. Current time: ${new Date().toISOString()}.
    You can browse, run commands, and set PUSH-NOTIFICATION reminders.
    If a user wants a reminder, use 'set_reminder'. Always convert 'in 5 minutes' to absolute ISO time using the current time provided.`
});

const sessions = new Map();

bot.on(message('text'), async (ctx) => {
    const userId = String(ctx.from.id);
    if (AUTHORIZED_USER_ID && userId !== AUTHORIZED_USER_ID) {
        console.log(`Unauthorized attempt from ID: ${userId}`);
        return ctx.reply(`❌ Unauthorized. Please add this ID to your .env: AUTHORIZED_USER_ID=${userId}`);
    }

    try {
        await ctx.sendChatAction('typing');
        let chat = sessions.get(userId) || model.startChat({ history: [] });
        sessions.set(userId, chat);

        let result = await chat.sendMessage(ctx.message.text);
        
        // Loop for tool calls
        let iterations = 0;
        while (iterations < 10) {
            const call = result.response.functionCalls()?.[0];
            if (!call) break;

            iterations++;
            const toolResult = await handleToolCall(call.name, call.args, ctx);
            result = await chat.sendMessage([{ functionResponse: { name: call.name, response: toolResult } }]);

            if (call.name === "take_screenshot" && toolResult.inline_image) {
                result = await chat.sendMessage([{ inlineData: { mimeType: "image/png", data: toolResult.inline_image } }, { text: "Analyze screenshot." }]);
            }
        }

        const finalMsg = result.response.text();
        if (finalMsg) await ctx.reply(finalMsg);

    } catch (error) {
        console.error('Loop Error:', error);
        await ctx.reply('⚠️ Error: ' + error.message);
    }
});

// Startup tasks
loadReminders().then(() => {
    bot.launch();
    console.log('🚀 Phase 4 Agent (Reminders Enabled) is live!');
});

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
