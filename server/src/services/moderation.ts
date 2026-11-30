/**
 * Acting on what people report. Used by the operator console and by the older command-line tool.
 * Removing hides a thing everywhere other people could see it; nothing is physically deleted, so it can be undone.
 */
import pool from '../config/database';
import { notify } from '../notifications/center';

export async function openReports(limit = 100) {
  return (await pool.query(`SELECT r.id, r.target_kind, r.target_id, r.reason, r.details, r.created_at, reporter.username AS reporter,
      (SELECT COUNT(*)::int FROM moderation_reports same WHERE same.target_kind = r.target_kind AND same.target_id = r.target_id AND same.status = 'open') AS reports,
      CASE WHEN r.target_kind = 'response' THEN (SELECT de.note FROM diary_entries de WHERE de.id = r.target_id)
           WHEN r.target_kind = 'comment' THEN (SELECT ec.body FROM entry_comments ec WHERE ec.id = r.target_id)
           ELSE (SELECT u.bio FROM users u WHERE u.id = r.target_id) END AS reported_text,
      CASE WHEN r.target_kind = 'response' THEN (SELECT u.username FROM diary_entries de JOIN users u ON u.id = de.user_id WHERE de.id = r.target_id)
           WHEN r.target_kind = 'comment' THEN (SELECT u.username FROM entry_comments ec JOIN users u ON u.id = ec.user_id WHERE ec.id = r.target_id)
           ELSE (SELECT u.username FROM users u WHERE u.id = r.target_id) END AS about,
      CASE WHEN r.target_kind = 'response' THEN EXISTS (SELECT 1 FROM entry_media em WHERE em.entry_id = r.target_id) ELSE FALSE END AS has_photo
    FROM moderation_reports r JOIN users reporter ON reporter.id = r.reporter_id
    WHERE r.status = 'open' ORDER BY r.created_at LIMIT $1`, [limit])).rows;
}

/** Settle a report, and every other open report about the same thing. Returns what it was about, or null if it is not open. */
export async function resolveReport(id: number, action: 'remove' | 'dismiss', reason: string) {
  return pool.transaction(async client => {
    const report = await client.query("SELECT target_kind, target_id FROM moderation_reports WHERE id = $1 AND status = 'open' FOR UPDATE", [id]);
    if (!report.rowCount) return null;
    const target = report.rows[0] as { target_kind: string; target_id: number };
    if (action === 'remove') {
      await client.query(`INSERT INTO moderation_actions (target_kind,target_id,reason) VALUES ($1,$2,$3)
        ON CONFLICT (target_kind,target_id) DO UPDATE SET reason = EXCLUDED.reason`, [target.target_kind, target.target_id, reason]);
    }
    const settled = await client.query(`UPDATE moderation_reports SET status = $1, resolved_at = CURRENT_TIMESTAMP
      WHERE target_kind = $2 AND target_id = $3 AND status = 'open' RETURNING id, reporter_id`, [action === 'remove' ? 'removed' : 'dismissed', target.target_kind, target.target_id]);
    // Everyone who reported it is told what was decided. A report that vanishes without a word teaches people not to bother.
    for (const row of settled.rows) {
      await notify(client, { userId: Number(row.reporter_id), kind: 'report_outcome', key: `report:${row.id}`, data: { outcome: action === 'remove' ? 'removed' : 'kept' } });
    }
    return { kind: target.target_kind, id: Number(target.target_id), settled: settled.rows.length };
  });
}

/** Take a person out of everything other people see and stop them changing anything but their own account. */
export async function restrict(personId: number, reason: string) {
  await pool.query(`INSERT INTO moderation_actions (target_kind,target_id,reason) VALUES ('person',$1,$2)
    ON CONFLICT (target_kind,target_id) DO UPDATE SET reason = EXCLUDED.reason`, [personId, reason]);
}
/** Undo a removal or a restriction. */
export async function restore(kind: 'person' | 'response' | 'comment', id: number) {
  return (await pool.query('DELETE FROM moderation_actions WHERE target_kind = $1 AND target_id = $2 RETURNING 1', [kind, id])).rows.length > 0;
}
