/**
 * Scenario harness: PGlite (same schema) + FakeClock + FakeTransport + mocked Gemini.
 * Times are minutes after T0 (the upload instant). Ticks every 30 s like TIME-02.
 */
import { and, asc, eq } from "drizzle-orm";
import { expect } from "vitest";
import { FakeClock } from "@/lib/clock";
import { loadConfig, type Config } from "@/lib/config";
import type { Ctx } from "@/lib/context";
import { MockModel, RuleWrappedClassifier } from "@/lib/interpret/classifier";
import type { Classification } from "@/lib/interpret/schema";
import { MemoryLogger } from "@/lib/log";
import { FakeTransport, type IncomingMail } from "@/lib/mail/transport";
import { handleUpload, type UploadResponse } from "@/lib/engine/upload";
import { tick } from "@/lib/engine/scheduler";
import { rebuildReport } from "@/lib/engine/close";
import { checkAll } from "@/lib/evals/hard";
import { createPgliteDb } from "@/lib/store/pglite";
import { events, guests, inbound, notices, outbound } from "@/lib/store/schema";
import type { Db, GuestRow, OutboundRow } from "@/lib/store/types";
import { buildWorkbook, type WorkbookSpec } from "./workbook";

export const T0 = Date.UTC(2026, 11, 1, 4, 30, 0); // 10:00 IST

export function att(
  plusOnes: number | null,
  diets: string[][] = [],
  extra: Partial<Classification> = {},
): Classification {
  const people =
    plusOnes === null
      ? [{ who: "guest", diet: diets[0] ?? ["NONE"] }]
      : Array.from({ length: plusOnes + 1 }, (_, i) => ({
          who: i === 0 ? "guest" : `plus_one_${i}`,
          diet: diets[i] ?? ["NONE"],
        }));
  return {
    intent: "ATTENDING",
    plus_ones: plusOnes,
    party_size_clear: plusOnes !== null,
    attendance_clear: true,
    people,
    opt_out: false,
    auto_reply: false,
    mentions_other_guests: false,
    question_for_host: null,
    suspicious_instructions: false,
    confidence: 0.95,
    evidence: "",
    ...extra,
  };
}
export function dec(extra: Partial<Classification> = {}): Classification {
  return { ...att(0), intent: "DECLINED", people: [], ...extra };
}
export function unc(extra: Partial<Classification> = {}): Classification {
  return {
    ...att(null),
    intent: "UNCLEAR",
    plus_ones: null,
    party_size_clear: false,
    attendance_clear: false,
    people: [],
    ...extra,
  };
}
export function nar(question: string): Classification {
  return { ...unc(), intent: "NOT_AN_RSVP", question_for_host: question };
}

type Scheduled = { at: number; mail: IncomingMail };

export class Scenario {
  db!: Db;
  close!: () => Promise<void>;
  clock = new FakeClock(T0);
  transport = new FakeTransport();
  log = new MemoryLogger();
  answers = new Map<string, Classification | string>();
  model = new MockModel((text) => this.answers.get(text.trim()) ?? null);
  config: Config;
  ctx!: Ctx;
  upload?: UploadResponse;
  runId = "";
  private scheduled: Scheduled[] = [];
  private seq = 0;
  t = 0; // minutes since T0

  constructor(cfg: Partial<Config> = {}) {
    this.config = loadConfig(cfg);
  }

  static async create(
    cfg: Partial<Config> = {},
    db?: { db: Db; close: () => Promise<void> },
  ): Promise<Scenario> {
    const s = new Scenario(cfg);
    const d = db ?? (await createPgliteDb());
    s.db = d.db;
    let closed = false;
    s.close = async () => {
      if (closed) return;
      closed = true;
      await d.close();
    };
    s.ctx = {
      db: s.db,
      clock: s.clock,
      transport: s.transport,
      classifier: new RuleWrappedClassifier(
        s.model,
        s.config,
        () => 0,
        async () => {},
      ),
      config: s.config,
      log: s.log,
    };
    return s;
  }

  /** Start a fresh process on the same database (restart simulation, TIME-06). */
  restart(): void {
    this.ctx = {
      ...this.ctx,
      classifier: new RuleWrappedClassifier(
        this.model,
        this.config,
        () => 0,
        async () => {},
      ),
    };
  }

  async uploadSpec(spec: WorkbookSpec, filename = "roster.xlsx"): Promise<UploadResponse> {
    return this.uploadBytes(await buildWorkbook(spec), filename);
  }

  async uploadBytes(bytes: Uint8Array, filename = "roster.xlsx"): Promise<UploadResponse> {
    this.upload = await handleUpload(this.ctx, { bytes, filename });
    if (this.upload.ok) this.runId = this.upload.runId;
    return this.upload;
  }

  async guest(gid: string): Promise<GuestRow> {
    const [g] = await this.db
      .select()
      .from(guests)
      .where(and(eq(guests.runId, this.runId), eq(guests.guestId, gid)));
    return g;
  }

  /** Schedule a guest reply arriving at minute `at` (received time). */
  async reply(
    at: number,
    gid: string,
    text: string,
    cls?: Classification | string,
    opts: {
      from?: string;
      headers?: Record<string, string>;
      calendar?: string;
      subject?: string;
      viaToken?: boolean;
      to?: string;
    } = {},
  ) {
    const g = await this.guest(gid);
    if (cls !== undefined) this.answers.set(text.trim(), cls);
    const mail: IncomingMail = {
      messageId: `<in-${++this.seq}@guest.test>`,
      from: opts.from ?? g.email,
      to: [
        opts.to ??
          (opts.viaToken === false ? "rsvp@bb.test" : this.transport.replyAddress(g.replyToken)),
      ],
      subject: opts.subject ?? "Re: invitation",
      text,
      headers: opts.headers ?? {},
      receivedAt: new Date(T0 + Math.round(at * 60_000)),
      inReplyTo: g.inviteMessageId ?? undefined,
      calendar: opts.calendar,
    };
    this.scheduled.push({ at, mail });
  }

  /** Raw inbound message at minute `at` (bounces, unmatched senders...). */
  raw(at: number, mail: Omit<IncomingMail, "receivedAt" | "messageId"> & { messageId?: string }) {
    this.scheduled.push({
      at,
      mail: {
        messageId: mail.messageId ?? `<raw-${++this.seq}@x.test>`,
        ...mail,
        receivedAt: new Date(T0 + Math.round(at * 60_000)),
      },
    });
  }

  async tickOnce(source = "test") {
    const due = this.scheduled.filter((s) => s.at <= this.t + 1e-9);
    this.scheduled = this.scheduled.filter((s) => s.at > this.t + 1e-9);
    for (const s of due) this.transport.deliver(s.mail);
    return tick(this.ctx, source);
  }

  /** Advance in 30 s ticks up to and including minute `until`. */
  async runUntil(until: number, stepMin = 0.5, opts: { doubleTick?: boolean } = {}) {
    while (this.t <= until + 1e-9) {
      this.clock.set(T0 + Math.round(this.t * 60_000));
      await this.tickOnce();
      if (opts.doubleTick) await this.tickOnce("double");
      this.t = Math.round((this.t + stepMin) * 1000) / 1000;
    }
    this.t = Math.round((this.t - stepMin) * 1000) / 1000;
    this.t = Math.round((this.t + stepMin) * 1000) / 1000;
  }

  /** Jump the clock without ticking (downtime). */
  jump(toMin: number) {
    this.t = toMin;
    this.clock.set(T0 + Math.round(toMin * 60_000));
  }

  async outbound(): Promise<OutboundRow[]> {
    return this.db
      .select()
      .from(outbound)
      .where(and(eq(outbound.runId, this.runId), eq(outbound.status, "SENT")))
      .orderBy(asc(outbound.id));
  }

  async guestLog(gid: string): Promise<string[]> {
    return (await this.outbound())
      .filter((o) => o.guestId === gid)
      .map((o) => `${o.type}@${(o.sentAt!.getTime() - T0) / 60_000}`);
  }

  async report(): Promise<string | null> {
    return (await this.outbound()).find((o) => o.type === "FINAL_REPORT")?.body ?? null;
  }

  async event() {
    const [e] = await this.db.select().from(events).where(eq(events.runId, this.runId));
    return e;
  }

  async noticeEmails(): Promise<OutboundRow[]> {
    return (await this.outbound()).filter((o) => o.type === "NOTICE");
  }

  async noticesRows() {
    return this.db.select().from(notices).where(eq(notices.runId, this.runId));
  }

  async inboundRows() {
    return this.db.select().from(inbound).where(eq(inbound.runId, this.runId));
  }

  /** Family A (E-A01..E-A17) + E-A15 + DATA-03 log check; runs after every scenario test. */
  async assertFamilyA() {
    const v = await checkAll(this.db, this.runId);
    expect(v, JSON.stringify(v, null, 1)).toEqual([]);
    const sent = await this.report();
    if (sent) expect(await rebuildReport(this.db, this.runId)).toBe(sent); // E-A15
    const roster = await this.db.select().from(guests).where(eq(guests.runId, this.runId));
    for (const line of this.log.lines) {
      for (const g of roster) {
        expect(line.includes(g.emailNorm)).toBe(false);
        expect(line.includes(g.name)).toBe(false);
      }
    }
  }
}

export function minutesOf(o: OutboundRow): number {
  return (o.sentAt!.getTime() - T0) / 60_000;
}
