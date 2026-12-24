// SQLite, built into Node. Holds counts and findings only: no usernames, addresses or text.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { VERSION } from './schema.mjs';

export class Store {
  constructor(file = ':memory:') {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS minutes (minute INTEGER, src TEXT, grp TEXT, n INTEGER, v INTEGER, PRIMARY KEY (minute, src, grp)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS hours (hour INTEGER, src TEXT, grp TEXT, n INTEGER, v INTEGER, PRIMARY KEY (hour, src, grp)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS coverage (minute INTEGER, src TEXT, ok INTEGER, PRIMARY KEY (minute, src)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS incidents (id INTEGER PRIMARY KEY, src TEXT, type TEXT, began INTEGER, ended INTEGER, detail TEXT);
      CREATE INDEX IF NOT EXISTS incidents_began ON incidents (began);
      CREATE TABLE IF NOT EXISTS crawler_days (src TEXT, day TEXT, crawler TEXT, verdict TEXT, hits INTEGER, sources INTEGER, PRIMARY KEY (src, day, crawler, verdict)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS robots_files (crawl TEXT, file TEXT, sites INTEGER, counts TEXT, PRIMARY KEY (crawl, file)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS facts (name TEXT PRIMARY KEY, at INTEGER, value TEXT);
      PRAGMA user_version=${VERSION};`);
    this.q = new Map();
  }
  sql(text) { let s = this.q.get(text); if (!s) this.q.set(text, (s = this.db.prepare(text))); return s; }
  tx(fn) { this.db.exec('BEGIN'); try { fn(); this.db.exec('COMMIT'); } catch (e) { this.db.exec('ROLLBACK'); throw e; } }

  addMinute(minute, rows, coverage) {
    this.tx(() => {
      for (const [src, grp, n] of rows) this.sql('INSERT INTO minutes VALUES (?,?,?,?,?) ON CONFLICT DO UPDATE SET n = n + excluded.n').run(minute, src, grp, n, VERSION);
      for (const [src, grp, n] of rows) this.sql('INSERT INTO hours VALUES (?,?,?,?,?) ON CONFLICT DO UPDATE SET n = n + excluded.n').run(Math.floor(minute / 60), src, grp, n, VERSION);
      // A restart inside one minute leaves that minute incomplete, so the worse verdict wins.
      for (const [src, ok] of coverage) this.sql('INSERT INTO coverage VALUES (?,?,?) ON CONFLICT DO UPDATE SET ok = MIN(ok, excluded.ok)').run(minute, src, ok ? 1 : 0);
    });
  }
  minutes(from) { return this.sql('SELECT minute, src, grp, n FROM minutes WHERE minute >= ? ORDER BY minute').all(from); }
  coverage(from) { return this.sql('SELECT minute, src, ok FROM coverage WHERE minute >= ? ORDER BY minute').all(from); }
  hours(from) { return this.sql('SELECT hour, src, grp, n FROM hours WHERE hour >= ? ORDER BY hour').all(from); }
  coverageHours(from) { return this.sql('SELECT minute / 60 AS hour, src, SUM(ok) AS good FROM coverage WHERE minute >= ? GROUP BY 1, 2').all(from * 60); }
  usualMinutes(src, before, limit = 60) {
    return this.sql(`SELECT c.minute, COALESCE(SUM(m.n), 0) AS n FROM coverage c LEFT JOIN minutes m ON m.minute = c.minute AND m.src = c.src
      WHERE c.src = ? AND c.ok = 1 AND c.minute < ? AND c.minute >= ? GROUP BY c.minute ORDER BY c.minute DESC LIMIT ?`).all(src, before, before - 180, limit).map((r) => r.n);
  }
  openIncident(src, type, began, detail) { return Number(this.sql('INSERT INTO incidents (src, type, began, detail) VALUES (?,?,?,?)').run(src, type, began, detail).lastInsertRowid); }
  closeIncident(id, ended) { this.sql('UPDATE incidents SET ended = ? WHERE id = ?').run(ended, id); }
  closeLeftovers(at) { this.sql('UPDATE incidents SET ended = ? WHERE ended IS NULL').run(at); }
  incidents(limit = 60) { return this.sql('SELECT * FROM incidents ORDER BY began DESC, id DESC LIMIT ?').all(limit); }

  setCrawlerDay(src, day, rows) {
    this.tx(() => {
      this.sql('DELETE FROM crawler_days WHERE src = ? AND day = ?').run(src, day);
      for (const r of rows) this.sql('INSERT INTO crawler_days VALUES (?,?,?,?,?,?)').run(src, day, r.crawler, r.verdict, r.hits, r.sources);
    });
  }
  crawlerDays(src, from = '') { return this.sql('SELECT day, crawler, verdict, hits, sources FROM crawler_days WHERE src = ? AND day >= ? ORDER BY day').all(src, from); }
  addRobotsFile(crawl, file, sites, counts) { this.sql('INSERT OR REPLACE INTO robots_files VALUES (?,?,?,?)').run(crawl, file, sites, JSON.stringify(counts)); }
  robotsFiles() { return this.sql('SELECT * FROM robots_files').all().map((r) => ({ ...r, counts: JSON.parse(r.counts) })); }
  setFact(name, value) { this.sql('INSERT OR REPLACE INTO facts VALUES (?,?,?)').run(name, Date.now(), JSON.stringify(value)); }
  fact(name) { const r = this.sql('SELECT at, value FROM facts WHERE name = ?').get(name); return r && { at: r.at, value: JSON.parse(r.value) }; }

  prune(nowMs) {
    const m = Math.floor(nowMs / 60_000), week = m - 7 * 1440;
    this.sql('DELETE FROM minutes WHERE minute < ?').run(week);
    this.sql('DELETE FROM coverage WHERE minute < ?').run(m - 90 * 1440);
    this.sql('DELETE FROM hours WHERE hour < ?').run(Math.floor(m / 60) - 730 * 24);
    this.sql('DELETE FROM incidents WHERE began < ?').run(nowMs - 90 * 86_400_000);
  }
  close() { this.db.close(); }
}
