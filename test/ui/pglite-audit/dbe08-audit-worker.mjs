const limitPages = 4096;
const memories = [];

const allocations = [];
const NativeMemory = WebAssembly.Memory;
WebAssembly.Memory = class ObservedMemory extends NativeMemory {
  constructor(descriptor) {
    super({ ...descriptor, maximum: Math.min(descriptor.maximum ?? limitPages, limitPages) });
    memories.push(this);
    allocations.push({ initial: descriptor.initial, maximum: Math.min(descriptor.maximum ?? limitPages, limitPages) });
  }
};

const pglite = import('/vendor/index.js');
let db;
async function permissionProbe() {
  await db.exec(`CREATE TABLE orders (id int, amount int);
    CREATE TABLE customers (id int, city text, email text);
    INSERT INTO orders VALUES (1, 10);
    INSERT INTO customers VALUES (1, 'Toyama', 'example@example.test');
    CREATE ROLE report_reader;
    GRANT SELECT ON orders TO report_reader;
    GRANT SELECT (id, city) ON customers TO report_reader;
    SET ROLE report_reader;`);
  const allowed = await db.query('SELECT id, city FROM customers');
  let denied = null;
  try { await db.query('SELECT email FROM customers'); }
  catch (error) { denied = error.code; }
  await db.exec('RESET ROLE');
  return { allowed: allowed.rows[0].city === 'Toyama', denied };
}

const jobs = {
  async start() {
    const { PGlite } = await pglite;
    db = await PGlite.create({ dataDir: 'memory://', initialMemory: 128 * 1024 * 1024 });
    const growthRejected = memories.map(memory => {
      try { memory.grow(limitPages + 1 - memory.buffer.byteLength / 65536); return false; }
      catch (error) { return error instanceof RangeError; }
    });
    const storage = await indexedDB.databases();
    return { allocations, growthRejected, gameCanaryVisible: storage.some(item => item.name === 'game-save-audit') };
  },
  permissions: permissionProbe,
  memoryScope() {
    const sample = new Uint8Array(16 * 1024 * 1024);
    sample.fill(1);
    return { nonWasmBytes: sample.byteLength, touched: sample.at(-1) === 1,
      pageMemoryMeasurementAvailable: typeof performance.measureUserAgentSpecificMemory === 'function' };
  },
  async external(url) {
    try { await fetch(url); return { blocked: false }; }
    catch { return { blocked: true }; }
  },
  async statementTimeout() {
    await db.exec("SET statement_timeout = '150ms'");
    const start = performance.now();
    try { await db.query('SELECT pg_sleep(1)'); return { code: 'OK', elapsed: performance.now() - start }; }
    catch (error) { return { code: error.code, elapsed: performance.now() - start }; }
  },
  async force() {
    await db.exec("SET statement_timeout = 0; BEGIN; CREATE TABLE worker_only (value int); INSERT INTO worker_only VALUES (1);");
    self.postMessage({ started: true });
    await db.query('SELECT pg_sleep(5)');
    return { unexpectedCompletion: true };
  },
  async afterRestart() {
    const result = await db.query("SELECT to_regclass('worker_only') AS leftover");
    return { leftover: result.rows[0].leftover, permissions: await permissionProbe() };
  },
};

self.onmessage = async ({ data: { job, args } }) => {
  try {
    if (!Object.hasOwn(jobs, job)) throw new Error('Unknown audit operation');
    self.postMessage({ result: await jobs[job](...args) });
  } catch (error) { self.postMessage({ error: String(error.message ?? error) }); }
};
