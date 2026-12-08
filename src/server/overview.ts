import "server-only";
import { cache } from "react";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { MODULES, type ModuleId } from "@/lib/modules";

export type OverviewNumbers = {
  generatedAt: string;
  /** The number in the headline (VITA-105): urgent news items, not dismissed; 0 while News is off. */
  urgent: number;
  activeModules: ModuleId[];
  news: { urgent: number; newToday: number; important: number };
  projects: { dueToday: number; overdue: number; open: number; atRisk: number; weekDonePct: number | null };
  reading: { book: { title: string; author: string | null; page: number; pages: number | null } | null; pagesToday: number };
  assistant: { callsToday: number; lastTool: string | null; lastAt: string | null };
  last7: { days: string[]; tasksDone: number[]; pagesRead: number[] };
};

type Row = {
  active: string[] | null;
  news_urgent: number;
  news_new: number;
  news_important: number;
  due_today: number;
  overdue: number;
  open: number;
  at_risk: number;
  week_done: number;
  week_open: number;
  book: { title: string; author: string | null; page: number | null; pages: number | null } | null;
  pages_today: number;
  calls_today: number;
  last_tool: string | null;
  last_at: string | null;
  days: { d: string; t: number; p: number }[];
};

/**
 * Every number of the overview in one SQL statement (one round trip, VITA-105).
 * Day boundaries follow the profile time zone. Reads other modules' tables read-only.
 */
export const getOverviewNumbers = cache(loadOverviewNumbers);

async function loadOverviewNumbers(): Promise<OverviewNumbers> {
  const res = await db.execute(sql`
    with tz as (
      select coalesce((select value #>> '{}' from settings where key = 'profile.timezone'), 'Europe/Berlin') as z
    ),
    t as (
      select z, (now() at time zone z)::date as today, date_trunc('week', now() at time zone z)::date as week_start from tz
    ),
    pinned as (
      select b.title, b.author, b.pages, rp.page
      from books b left join reading_positions rp on rp.book_id = b.id
      where b.pinned = true limit 1
    ),
    last_call as (select tool, created_at from mcp_calls order by created_at desc limit 1)
    select
      (select array_agg(distinct widget) from dashboard_widgets) as active,
      (select count(*)::int from item_scores s join items i on i.id = s.item_id
         where s.tier = 'urgent' and s.dismissed_at is null
         and coalesce(i.published_at, i.created_at) > now() - interval '48 hours') as news_urgent,
      (select count(*)::int from items i, t where (i.created_at at time zone 'UTC' at time zone t.z)::date = t.today) as news_new,
      (select count(*)::int from item_scores s join items i on i.id = s.item_id
         where s.tier = 'important'
         and coalesce(i.published_at, i.created_at) > now() - interval '48 hours') as news_important,
      (select count(*)::int from tasks k, t where k.status <> 'done' and (k.due_at at time zone t.z)::date = t.today) as due_today,
      (select count(*)::int from tasks k, t where k.status <> 'done' and (k.due_at at time zone t.z)::date < t.today) as overdue,
      (select count(*)::int from tasks k where k.status <> 'done') as open,
      (select count(*)::int from projects p where p.status = 'at_risk') as at_risk,
      (select count(*)::int from tasks k, t where k.status = 'done'
         and (k.completed_at at time zone 'UTC' at time zone t.z)::date >= t.week_start) as week_done,
      (select count(*)::int from tasks k, t where k.status <> 'done'
         and (k.due_at at time zone t.z)::date < t.week_start + 7) as week_open,
      (select row_to_json(pinned) from pinned) as book,
      (select coalesce(sum(pages_read), 0)::int from reading_sessions r, t where r.date = t.today) as pages_today,
      (select count(*)::int from mcp_calls c, t where (c.created_at at time zone 'UTC' at time zone t.z)::date = t.today) as calls_today,
      (select tool from last_call) as last_tool,
      (select to_char(created_at at time zone 'UTC' at time zone (select z from tz), 'YYYY-MM-DD"T"HH24:MI') from last_call) as last_at,
      (select json_agg(json_build_object(
          'd', to_char(g.d, 'YYYY-MM-DD'),
          't', (select count(*) from tasks k where k.status = 'done'
                  and (k.completed_at at time zone 'UTC' at time zone t.z)::date = g.d),
          'p', (select coalesce(sum(r.pages_read), 0) from reading_sessions r where r.date = g.d)
        ) order by g.d)
       from t, generate_series(t.today - 6, t.today, interval '1 day') as g(d)) as days
  `);
  const r = (res as unknown as Row[])[0];
  const active = new Set<string>(r.active ?? []);
  for (const m of MODULES) if (m.alwaysOn) active.add(m.id);
  const urgent = active.has("news") ? r.news_urgent : 0;
  const weekTotal = r.week_done + r.week_open;
  const days = r.days ?? [];
  return {
    generatedAt: new Date().toISOString(),
    urgent,
    activeModules: MODULES.filter((m) => active.has(m.id)).map((m) => m.id),
    news: { urgent: r.news_urgent, newToday: r.news_new, important: r.news_important },
    projects: {
      dueToday: r.due_today,
      overdue: r.overdue,
      open: r.open,
      atRisk: r.at_risk,
      weekDonePct: weekTotal ? Math.round((r.week_done / weekTotal) * 100) : null,
    },
    reading: {
      book: r.book ? { title: r.book.title, author: r.book.author, page: r.book.page ?? 1, pages: r.book.pages } : null,
      pagesToday: r.pages_today,
    },
    assistant: { callsToday: r.calls_today, lastTool: r.last_tool, lastAt: r.last_at },
    last7: {
      days: days.map((d) => d.d),
      tasksDone: days.map((d) => Number(d.t)),
      pagesRead: days.map((d) => Number(d.p)),
    },
  };
}
