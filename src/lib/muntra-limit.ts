import { Redis } from "@upstash/redis";

const budget = 70;
const windowMs = 60_000;
const pauseMs = 60_000;
const cacheMs = 60_000;
const busyError = "Bokningen tar emot för många förfrågningar just nu. Vänta en minut eller ring kliniken.";

const slide = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local budget = tonumber(ARGV[3])
local member = ARGV[4]
redis.call("ZREMRANGEBYSCORE", key, "-inf", now - window)
local count = redis.call("ZCARD", key)
if count >= budget then
  redis.call("PEXPIRE", key, window)
  return 0
end
redis.call("ZADD", key, now, member)
redis.call("PEXPIRE", key, window)
return 1
`;

const memoryPatients = new Map<string, number>();
const memoryCalls: number[] = [];
let memoryPausedUntil = 0;
let memoryGeneration = 0;
const memoryCache = new Map<string, { at: number; value: string }>();

let redisClient: Redis | null | undefined;
let slideScript: { eval(keys: string[], args: string[]): Promise<number> } | null = null;

function envValue(...names: string[]) {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return "";
}

export function sharedRedis() {
  if (redisClient !== undefined) return redisClient;
  const url = envValue(
    "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_KV_REST_API_URL",
    "KV_REST_API_URL",
  );
  const token = envValue(
    "UPSTASH_REDIS_REST_TOKEN",
    "UPSTASH_REDIS_REST_KV_REST_API_TOKEN",
    "KV_REST_API_TOKEN",
  );
  redisClient = url && token ? new Redis({ url, token }) : null;
  return redisClient;
}

function memoryAllow(now: number) {
  if (now < memoryPausedUntil) return false;
  while (memoryCalls.length && memoryCalls[0] <= now - windowMs) memoryCalls.shift();
  if (memoryCalls.length >= budget) return false;
  memoryCalls.push(now);
  return true;
}

export function muntraBusyError() {
  return busyError;
}

export function muntraLimitShared() {
  return sharedRedis() !== null;
}

export async function reserveMuntraCall(live = false) {
  const now = Date.now();
  const client = sharedRedis();
  if (!client) {
    if (process.env.VERCEL) return false;
    return memoryAllow(now);
  }
  try {
    const paused = await client.get("muntra:pause");
    if (paused) return false;
    const member = `${now}-${Math.random().toString(36).slice(2)}`;
    slideScript ??= client.createScript<number>(slide);
    const allowed = await slideScript.eval(
      ["muntra:calls"],
      [String(now), String(windowMs), String(budget), member],
    );
    return Number(allowed) === 1;
  } catch {
    return false;
  }
}

export async function pauseMuntra() {
  const until = Date.now() + pauseMs;
  memoryPausedUntil = until;
  const client = sharedRedis();
  if (!client) return;
  try {
    await client.set("muntra:pause", "1", { ex: 60 });
  } catch {
    memoryPausedUntil = until;
  }
}

export async function noteMuntraResponse(status: number | "timeout") {
  if (status === 429) await pauseMuntra();
}

async function generation(client: Redis | null) {
  if (!client) return String(memoryGeneration);
  try {
    const value = await client.get("muntra:slots:gen");
    return String(value ?? 0);
  } catch {
    return null;
  }
}

export async function readSlotCache<T>(key: string): Promise<T | null | "down"> {
  const client = sharedRedis();
  const gen = await generation(client);
  if (gen === null) return "down";
  const id = `${gen}:${key}`;
  if (!client) {
    const row = memoryCache.get(id);
    if (!row || Date.now() - row.at >= cacheMs) return null;
    return JSON.parse(row.value) as T;
  }
  try {
    const value = await client.get<string>(`muntra:slots:${id}`);
    if (!value) return null;
    return (typeof value === "string" ? JSON.parse(value) : value) as T;
  } catch {
    return "down";
  }
}

export async function writeSlotCache(key: string, value: unknown) {
  const client = sharedRedis();
  const gen = await generation(client);
  if (gen === null) return;
  const id = `${gen}:${key}`;
  const body = JSON.stringify(value);
  if (!client) {
    memoryCache.set(id, { at: Date.now(), value: body });
    return;
  }
  try {
    await client.set(`muntra:slots:${id}`, body, { ex: 60 });
  } catch {
    return;
  }
}

export async function claimSlotFetch(key: string) {
  const client = sharedRedis();
  if (!client) return true;
  const gen = await generation(client);
  if (gen === null) return false;
  try {
    const result = await client.set(`muntra:slots:lock:${gen}:${key}`, "1", { nx: true, ex: 15 });
    return result === "OK";
  } catch {
    return false;
  }
}

export async function forgetSlotCache() {
  memoryGeneration += 1;
  memoryCache.clear();
  const client = sharedRedis();
  if (!client) return;
  try {
    await client.incr("muntra:slots:gen");
  } catch {
    return;
  }
}

function patientKey(personalId: string) {
  const digits = personalId.replace(/\D/g, "");
  return digits ? `muntra:patient:${digits}` : "";
}

export async function claimPatient(personalId: string, untilMs: number) {
  const key = patientKey(personalId);
  if (!key) return false;
  const ttl = Math.max(60, Math.ceil((untilMs - Date.now()) / 1000));
  const client = sharedRedis();
  if (!client) {
    const current = memoryPatients.get(key) ?? 0;
    if (current > Date.now()) return false;
    memoryPatients.set(key, Date.now() + ttl * 1000);
    return true;
  }
  try {
    const result = await client.set(key, "1", { nx: true, ex: ttl });
    return result === "OK";
  } catch {
    return "down";
  }
}

export async function releasePatient(personalId: string) {
  const key = patientKey(personalId);
  if (!key) return;
  memoryPatients.delete(key);
  const client = sharedRedis();
  if (!client) return;
  try {
    await client.del(key);
  } catch {
    return;
  }
}

export function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
