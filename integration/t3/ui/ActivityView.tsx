import { useContext, useEffect, useState } from "react";
import { byOthers } from "./activityWords";
import { BoardActivity, joinRows, rowKey } from "./BoardActivity";
import type { ActivityRow } from "./desktop";
import { readActivitySeen, writeActivitySeen } from "./folds";
import { usePanel, ViewVisible } from "./panelContext";
import { ActivityLog } from "./SessionActivity";
import { muted } from "./styles";

export function ActivityView() {
  const { board, project, connection, session, sample, target } = usePanel();
  const visible = useContext(ViewVisible);
  const panel = board?.panel;
  const scope = sample ? undefined : connection?.look?.scope ?? panel?.lookScope;
  const read = sample ? undefined : board ? board.readActivity : project?.client.activity;
  const track = panel?.track.activity;
  // A visit keeps the time the last one ended, so what is new stays marked while the user reads it.
  const [visit, begin] = useState<{ scope: string | undefined; seen: number | undefined }>();
  const [wide, keep] = useState<{ key: string; rows?: readonly ActivityRow[]; failed?: true }>();
  const key = (panel?.track.id ?? "") + "/" + (scope ?? "");
  useEffect(() => {
    if (!visible) { begin(undefined); return; }
    begin({ scope, seen: scope ? readActivitySeen(scope) : undefined });
  }, [visible, scope]);
  async function readProject() {
    if (!read) return;
    try { const rows = await read("project"); keep({ key, rows }); }
    catch (error) { keep(old => ({ key, ...old?.key === key && old.rows && { rows: old.rows }, failed: true })); throw error; }
  }
  useEffect(() => {
    if (visible && read) readProject().catch(() => {});
  }, [visible, key, !!read]);
  const around = wide?.key === key ? wide.rows : undefined;
  const loading = !!read && wide?.key !== key;
  const rows = joinRows(around ?? [], track ?? []);
  const seen = visit?.seen;
  const news = seen === undefined ? undefined : new Set(loading ? [] : byOthers(around, track ?? []).filter(row => row.at > seen).map(rowKey));
  // A project that could not be read was not looked at, so its changes stay new.
  const newest = wide?.failed ? undefined : rows[0]?.at;
  useEffect(() => {
    if (visit?.scope && newest && !loading) writeActivitySeen(visit.scope, newest);
  }, [visit, newest, loading]);
  return <div data-askerdo-view="Activity" className="@container/activity min-w-0 text-xs">
    <div className="grid gap-x-8 gap-y-6 @min-[52rem]/activity:grid-cols-2">
      {track || read ? <BoardActivity key={key} rows={track} read={read} project={around} news={news} loading={loading} failed={wide?.key === key && wide.failed} refreshProject={read && readProject} /> :
        <section aria-label="Board history" className="self-start rounded-xl border border-dashed border-border p-3"><h3 className="text-[0.8125rem] font-semibold">Board history</h3>
          <p className={"mt-0.5 " + muted}>It shows here once this thread works on a track.</p></section>}
      <div className="min-w-0"><ActivityLog activity={session.activity} loadOlder={session.loadOlder} loading={session.loading} visible={visible} request={target} /></div>
    </div>
  </div>;
}
