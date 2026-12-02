import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { crawlResults, leads } from "@solver/db";
import { HiraClient, deriveDept } from "@solver/hira";
import type { PipelineContext } from "./context";

/**
 * 대표 진료과(leads.dept) 채우기. 기본은 비어 있는 리드만 — 사람이 정한 값은 건드리지 않는다.
 * force면 전부 다시 계산한다(분류 규칙을 바꿨을 때).
 */
export async function backfillDept(ctx: PipelineContext, opts: { force?: boolean } = {}): Promise<{ scanned: number; assigned: number; unclassified: number; byDept: Record<string, number> }> {
  const rows = await ctx.db
    .select({
      id: leads.id,
      name: leads.name,
      deptTags: leads.deptTags,
      dept: leads.dept,
      deptSpecialists: leads.deptSpecialists,
      // 최신 크롤의 요약 + 진료 항목 (전문의 수로 못 정한 리드의 추정 근거)
      siteText: sql<string | null>`(select concat_ws(' ', cr.summary, array_to_string(cr.services, ' ')) from ${crawlResults} cr where cr.lead_id = "leads"."id" and cr.summary is not null order by cr.fetched_at desc limit 1)`,
    })
    .from(leads)
    .where(opts.force ? sql`true` : isNull(leads.dept));
  const groups = new Map<string, string[]>();
  const cleared: string[] = [];
  let unclassified = 0;
  for (const r of rows) {
    const dept = deriveDept(r.name, r.deptTags, r.deptSpecialists, r.siteText);
    if (!dept) {
      unclassified += 1;
      if (r.dept) cleared.push(r.id);
      continue;
    }
    if (dept === r.dept) continue;
    groups.set(dept, [...(groups.get(dept) ?? []), r.id]);
  }
  const byDept: Record<string, number> = {};
  let assigned = 0;
  for (const [dept, ids] of groups) {
    byDept[dept] = ids.length;
    assigned += ids.length;
    for (let i = 0; i < ids.length; i += 1000) await ctx.db.update(leads).set({ dept }).where(inArray(leads.id, ids.slice(i, i + 1000)));
  }
  for (let i = 0; i < cleared.length; i += 1000) await ctx.db.update(leads).set({ dept: null }).where(inArray(leads.id, cleared.slice(i, i + 1000)));
  ctx.log(null, `대표 진료과 분류: ${rows.length}곳 확인 · ${assigned}곳 지정 · ${unclassified}곳 미분류`);
  return { scanned: rows.length, assigned, unclassified, byDept };
}

/**
 * 미분류 리드의 과목별 전문의 수를 심평원 상세 API로 받아 저장한 뒤 대표 진료과를 다시 계산한다.
 * 멱등: 이미 조회한 리드(deptSpecialists가 있는 리드)는 건너뛴다. 조회 실패는 저장하지 않아 다음 실행에서 다시 시도된다.
 */
export async function fetchDeptSpecialists(ctx: PipelineContext, opts: { limit?: number; parallel?: number } = {}): Promise<{ targets: number; fetched: number; failed: number; assigned: number; unclassified: number }> {
  const targets = await ctx.db
    .select({ id: leads.id, ykiho: leads.ykiho })
    .from(leads)
    .where(and(isNull(leads.dept), isNull(leads.deptSpecialists), isNotNull(leads.ykiho)))
    .orderBy(leads.createdAt)
    .limit(opts.limit ?? 100_000);
  const hira = new HiraClient({ dryRun: ctx.dryRun, intervalMs: 0 });
  let fetched = 0;
  let failed = 0;
  let next = 0;
  const worker = async () => {
    while (next < targets.length) {
      const t = targets[next++]!;
      try {
        const depts = await withRetry(() => hira.getDepartments(t.ykiho!));
        const specialists: Record<string, number> = {};
        for (const d of depts) if (d.dgsbjtCdNm) specialists[d.dgsbjtCdNm] = d.dgsbjtPrSdrCnt ?? 0;
        await ctx.db.update(leads).set({ deptSpecialists: specialists }).where(eq(leads.id, t.id));
        fetched += 1;
      } catch (e) {
        failed += 1;
        if (failed <= 20) ctx.log(t.id, `전문의 수 조회 실패: ${(e as Error).message.slice(0, 120)}`);
      }
      if ((fetched + failed) % 500 === 0) ctx.log(null, `전문의 수 조회 ${fetched + failed}/${targets.length} (실패 ${failed})`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.parallel ?? 4, targets.length) }, worker));
  const r = await backfillDept(ctx);
  return { targets: targets.length, fetched, failed, assigned: r.assigned, unclassified: r.unclassified };
}

/** 심평원 서버는 간헐적으로 커넥션 풀 고갈(resultCode=99)·타임아웃을 낸다 → 간격을 늘려 재시도 */
async function withRetry<T>(fn: () => Promise<T>, attempts = 5): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= attempts) throw e;
      await new Promise((r) => setTimeout(r, 1000 * i * i));
    }
  }
}
