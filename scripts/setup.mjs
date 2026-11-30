// Prepares the recorded person's Kala data before a recording, through Kala's own API.
//
//   setup:
//     clearUnsubmitted: true           # delete ALL of this person's unsubmitted entries (any date): a clean slate
//     removeFutureEntries: true        # delete unsubmitted entries dated after now (they block "Submit All")
//     fillWeek:                         # make the week add up before the video submits it
//       weeksAgo: 0                     # 0 = this week (only the weekdays before today), 1 = last week
//       totalHours: 40                  # what the week should add up to
//       reserveToday: 1.5               # hours the video itself adds today (left out of the fill)
//       project: Patient Portal Redesign
//       notes: [Design review, ...]     # optional entry descriptions, used in turn
//       replace: true                   # first delete this person's unsubmitted entries in that week
//     cancelTimeOffRequests: true      # cancel this person's pending time-off requests (earlier runs);
//                                      # { from: 2026-11-23, to: 2026-11-25 } also cancels approved ones on those days
//     timeOffBalance:                   # make sure they can request time off
//       policy: Vacation                # assigns them to the policy if needed
//       atLeastHours: 40                # tops the balance up to this (an Admin adjustment)
//
// Reads go through the recorded person's sign-in. Writes go through your own Admin sign-in
// (auth/state.json) when recording an impersonated `account:`, because Kala doesn't let
// Members add or change entries older than a couple of days.
import { log } from './lib.mjs';

const DEFAULT_NOTES = [
  'Design review', 'Sprint planning', 'Client sync', 'Prototype iteration', 'Usability testing notes',
  'Component library updates', 'Accessibility fixes', 'Stakeholder demo prep', 'Bug triage', 'Handoff docs',
];
const DAY_START = 8 * 60; // 08:00
const LUNCH = [12 * 60 + 30, 13 * 60 + 30]; // 12:30-13:30
const DAY_END = 23 * 60; // latest end time
const MAX_DAY = (LUNCH[0] - DAY_START) + (DAY_END - LUNCH[1]); // 14 h

// Calls one Kala API procedure (oRPC) from inside a page, so it carries that page's sign-in.
async function rpc(page, procedure, input) {
  const res = await page.evaluate(async ({ procedure, input }) => {
    const r = await fetch(`/rpc/${procedure}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input === undefined ? {} : { json: input }),
    });
    let body = null;
    try { body = await r.json(); } catch {}
    return { ok: r.ok, status: r.status, body };
  }, { procedure, input });
  if (!res.ok) {
    const msg = res.body?.json?.message || res.body?.json?.code || `HTTP ${res.status}`;
    throw new Error(`Kala refused ${procedure}: ${msg}`);
  }
  return res.body?.json;
}

// Wall-clock time in a timezone -> UTC Date.
function zoned(y, m, d, minutes, tz) {
  const guess = Date.UTC(y, m - 1, d, 0, minutes);
  const offsetAt = (t) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - t;
  };
  let t = guess - offsetAt(guess);
  t = guess - offsetAt(t);
  return new Date(t);
}

// Today's date (y, m, d) and weekday (0 = Sunday) in a timezone.
function today(tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short',
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { y: +p.year, m: +p.month, d: +p.day, dow };
}

async function listEntries(page, from, to) {
  const out = [];
  for (let n = 1; n < 50; n++) {
    const r = await rpc(page, 'timeEntry/list', { page: n, pageSize: 500, dateFrom: from.toISOString(), dateTo: to.toISOString() });
    out.push(...r.entries);
    if (out.length >= r.total || r.entries.length === 0) break;
  }
  return out;
}

const unsubmitted = (e) => !e.approvalStatus || e.approvalStatus === 'draft' || e.approvalStatus === 'rejected';
const hoursOf = (list) => list.reduce((h, e) => h + (e.endedAt ? (new Date(e.endedAt) - new Date(e.startedAt)) / 36e5 : 0), 0);
const fmt = (e, tz) => `${new Date(e.startedAt).toLocaleString('en-US', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' })}  ${e.description || '(no description)'}`;
const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// page: the recorded person's page. admin: a page signed in as you (Admin), or null to write as the person.
export async function runSetup(page, setup, admin = null) {
  if (!setup) return;
  const { preferences } = await rpc(page, 'organizationMember/getPreferences', {});
  const tz = preferences?.timezone || 'UTC';
  let targetUserId = null;
  if (admin) {
    const st = await rpc(page, 'impersonation/status', {});
    targetUserId = st?.targetUserId;
    if (!targetUserId) throw new Error('Setup: could not tell who is being impersonated. Run the login with --as again.');
  }
  const writer = admin || page;
  const remove = (e) => rpc(writer, 'timeEntry/remove', { id: e.id });
  log(`Setup: preparing data (their Kala timezone: ${tz}).`);

  if (setup.clearUnsubmitted) {
    const all = await listEntries(page, new Date('2000-01-02T00:00:00Z'), new Date('2099-12-31T00:00:00Z'));
    const drafts = all.filter((e) => unsubmitted(e) && e.endedAt);
    for (const e of drafts) {
      await remove(e);
      log(`Setup: deleted unsubmitted entry  ${fmt(e, tz)}`);
    }
    log(`Setup: cleared ${drafts.length} unsubmitted entr${drafts.length === 1 ? 'y' : 'ies'}.`);
  }

  if (setup.removeFutureEntries && !setup.clearUnsubmitted) {
    const now = new Date();
    const later = await listEntries(page, new Date(now.getTime() - 2 * 864e5), new Date(now.getTime() + 3 * 365 * 864e5));
    const future = later.filter((e) => unsubmitted(e) && e.endedAt && (new Date(e.startedAt) > now || new Date(e.endedAt) > now));
    for (const e of future) {
      await remove(e);
      log(`Setup: deleted future entry  ${fmt(e, tz)}`);
    }
    if (!future.length) log('Setup: no future entries to delete.');
  }

  if (setup.cancelTimeOffRequests) {
    // true: cancel pending requests. { from, to }: also cancel approved ones that overlap those dates,
    // so the video's request (and its approval) can be made again.
    const c = setup.cancelTimeOffRequests;
    const range = typeof c === 'object' ? [String(c.from), String(c.to || c.from)] : null;
    const { requests = [] } = await rpc(page, 'timeOff/requestGetForUser', {});
    const day = (v) => String(v).slice(0, 10);
    const hits = requests.filter((r) => r.status === 'pending' ||
      (range && r.status === 'approved' && day(r.dateFrom) <= range[1] && day(r.dateTo) >= range[0]));
    for (const r of hits) {
      await rpc(page, 'timeOff/requestCancel', { requestId: r.id });
      log(`Setup: cancelled ${r.status} time-off request  ${day(r.dateFrom)} to ${day(r.dateTo)}`);
    }
    if (!hits.length) log(`Setup: no time-off requests to cancel (${requests.length} request(s) in total).`);
  }

  if (setup.removeGroup) {
    // Deletes a group left over from an earlier run (group names must be unique), as you (Admin).
    const want = String(setup.removeGroup).trim().toLowerCase();
    const { groups = [] } = await rpc(writer, 'group/list', {});
    const hits = groups.filter((g) => String(g.name || '').trim().toLowerCase() === want);
    for (const g of hits) {
      await rpc(writer, 'group/remove', { id: g.id });
      log(`Setup: deleted leftover group "${g.name}"`);
    }
    if (!hits.length) log(`Setup: no group called "${setup.removeGroup}" to delete.`);
  }

  if (setup.removeTimeOffPolicy) {
    // Deletes a time-off policy left over from an earlier run, as you (Admin). Kala refuses (409)
    // only when the policy has time-off requests.
    const want = String(setup.removeTimeOffPolicy).trim().toLowerCase();
    const { policies = [] } = await rpc(writer, 'timeOff/policyList', {});
    const hits = policies.filter((x) => String(x.name || '').trim().toLowerCase() === want);
    for (const x of hits) {
      await rpc(writer, 'timeOff/policyDelete', { policyId: x.id });
      log(`Setup: deleted leftover time-off policy "${x.name}"`);
    }
    if (!hits.length) log(`Setup: no time-off policy called "${setup.removeTimeOffPolicy}" to delete.`);
  }

  // Deletes a project, then a client, left over from an earlier run, as you (Admin), by exact name only.
  // Kala refuses a project with time entries and a client with projects; that error stops the run.
  const firstList = (res) => (Array.isArray(res) ? res : Object.values(res || {}).find(Array.isArray) || []);
  for (const [key, router] of [['removeProject', 'project'], ['removeClient', 'client']]) {
    if (!setup[key]) continue;
    const want = String(setup[key]).trim().toLowerCase();
    const items = firstList(await rpc(writer, `${router}/list`, { search: String(setup[key]), includeArchived: true }));
    const hits = items.filter((x) => String(x.name || '').trim().toLowerCase() === want);
    for (const x of hits) {
      await rpc(writer, `${router}/remove`, { id: x.id });
      log(`Setup: deleted leftover ${router} "${x.name}"`);
    }
    if (!hits.length) log(`Setup: no ${router} called "${setup[key]}" to delete.`);
  }

  if (setup.removeReimbursements) {
    // Pending ones: the person cancels them. Approved or rejected ones: you (Admin) delete them.
    const want = String(setup.removeReimbursements.description || '').trim();
    if (!want) throw new Error('Setup: removeReimbursements needs a description.');
    const { adjustments = [] } = await rpc(page, 'payrollAdjustment/listMine', { pageSize: 100 });
    const hits = adjustments.filter((a) => a.type === 'reimbursement' && String(a.description || '').trim() === want);
    const keepApproved = !!setup.removeReimbursements.keepApproved;
    for (const a of hits) {
      // Kala never deletes an approved reimbursement. With keepApproved: true, leave those and go on
      // (the spec then targets the Pending row); without it, stop so the video shows only the new one.
      if (a.status === 'approved' && keepApproved) {
        log(`Setup: kept approved reimbursement  "${a.description}" (Kala can't delete approved ones).`);
        continue;
      }
      try {
        if (a.status === 'pending' || a.status === 'draft') await rpc(page, 'payrollAdjustment/cancelMyReimbursement', { adjustmentId: a.id });
        else await rpc(writer, 'payrollAdjustment/remove', { adjustmentId: a.id });
        log(`Setup: removed ${a.status} reimbursement  "${a.description}"`);
      } catch (e) {
        throw new Error(`Setup: couldn't remove the earlier ${a.status} reimbursement "${a.description}" (${e.message}). ` +
          (a.status === 'approved'
            ? 'Kala never deletes approved reimbursements. Change the description in the script, or add keepApproved: true under removeReimbursements if the spec targets the Pending row.'
            : 'Delete it in Kala (Expenses, ... menu) or change the description in the script, so the video shows only the new one.'));
      }
    }
    if (!hits.length) log('Setup: no earlier reimbursements to remove.');
  }

  if (setup.timeOffBalance) {
    const tb = setup.timeOffBalance;
    const want = (tb.atLeastHours ?? 40) * 3600; // Kala keeps balances in seconds
    // Changing balances and policy members is Admin-only: use your Admin sign-in when impersonating.
    const boss = admin || page;
    const who = targetUserId || (await rpc(page, 'impersonation/status', {}))?.userId;
    const { policies = [] } = await rpc(boss, 'timeOff/policyList', {});
    const policy = policies.find((p) => p.name === tb.policy);
    if (!policy) throw new Error(`Setup: there is no time-off policy called "${tb.policy}".`);
    let { balances = [] } = await rpc(page, 'timeOff/balanceGetForUser', {});
    let bal = balances.find((b) => b.policyId === policy.id);
    if (!bal) {
      await rpc(boss, 'timeOff/policyAssignMembers', { policyId: policy.id, userIds: [who] });
      log(`Setup: assigned them to the "${policy.name}" policy.`);
      ({ balances = [] } = await rpc(page, 'timeOff/balanceGetForUser', {}));
      bal = balances.find((b) => b.policyId === policy.id);
    }
    const have = bal?.available ?? 0;
    if (have < want) {
      await rpc(boss, 'timeOff/balanceAdjust', {
        userId: who, policyId: policy.id, amount: want - have, reason: 'Tutorial video recording',
      });
      log(`Setup: topped up "${policy.name}" from ${(have / 3600).toFixed(1)} h to ${(want / 3600).toFixed(1)} h.`);
    } else {
      log(`Setup: "${policy.name}" balance is ${(have / 3600).toFixed(1)} h, enough.`);
    }
  }

  const fw = setup.fillWeek;
  if (!fw) return;
  const weeksAgo = fw.weeksAgo ?? 1;
  const total = fw.totalHours ?? 40;
  const reserve = weeksAgo === 0 ? (fw.reserveToday ?? 0) : 0;
  const t = today(tz);
  const sinceMonday = (t.dow + 6) % 7;
  const monday = new Date(Date.UTC(t.y, t.m - 1, t.d - sinceMonday - 7 * weeksAgo));
  // Weekdays to fill: Mon-Fri, or for this week only the ones before today.
  const count = weeksAgo === 0 ? Math.min(sinceMonday, 5) : 5;
  const days = [...Array(count).keys()].map((i) => new Date(monday.getTime() + i * 864e5));
  if (!days.length) throw new Error('Setup: today is Monday, so this week has no earlier days to fill. Use weeksAgo: 1.');
  const weekFrom = zoned(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate(), 0, tz);
  const weekTo = weeksAgo === 0 ? new Date() : new Date(weekFrom.getTime() + 7 * 864e5 - 1);

  const { projects } = await rpc(page, 'project/list', { search: fw.project, pageSize: 50 });
  const project = projects.find((p) => p.name === fw.project);
  if (!project) {
    throw new Error(`Setup: this person can't log time to "${fw.project}". Use a project from their Project picker.`);
  }

  let existing = await listEntries(page, weekFrom, weekTo);
  if (fw.replace) {
    for (const e of existing.filter(unsubmitted)) {
      await remove(e);
      log(`Setup: deleted unsubmitted entry  ${fmt(e, tz)}`);
    }
    existing = existing.filter((e) => !unsubmitted(e));
  }
  const kept = hoursOf(existing);
  if (kept > 0) log(`Setup: keeping ${kept.toFixed(2)} h already in that week.`);

  // Spread what's missing over the days, in quarter hours.
  const quarters = Math.round((total - reserve - kept) * 4);
  if (quarters <= 0) {
    log(`Setup: the week already has ${total} h or more; nothing to add.`);
    return;
  }
  const perDay = days.map((_, i) => Math.floor(quarters / days.length) + (i < quarters % days.length ? 1 : 0));
  if (perDay[0] * 15 > MAX_DAY) {
    throw new Error(`Setup: ${total} h needs more than ${MAX_DAY / 60} h a day on ${days.length} day(s). Lower totalHours or use weeksAgo: 1.`);
  }

  const notes = fw.notes?.length ? fw.notes : DEFAULT_NOTES;
  let n = 0;
  for (const [i, day] of days.entries()) {
    const minutes = perDay[i] * 15;
    const morning = Math.min(minutes, LUNCH[0] - DAY_START);
    const blocks = [[DAY_START, DAY_START + morning]];
    if (minutes > morning) blocks.push([LUNCH[1], LUNCH[1] + (minutes - morning)]);
    const Y = day.getUTCFullYear(), M = day.getUTCMonth() + 1, D = day.getUTCDate();
    for (const [a, b] of blocks) {
      const entry = {
        projectId: project.id,
        startedAt: zoned(Y, M, D, a, tz).toISOString(),
        endedAt: zoned(Y, M, D, b, tz).toISOString(),
        description: notes[n++ % notes.length],
      };
      if (admin) await rpc(admin, 'timeEntry/createForOther', { ...entry, targetUserId, billable: !!project.billableByDefault });
      else await rpc(page, 'timeEntry/create', entry);
    }
    const label = day.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
    log(`Setup: ${label}  ${blocks.map(([a, b]) => `${hhmm(a)}-${hhmm(b)}`).join(', ')}`);
  }
  log(`Setup: the week now adds up to ${total - reserve} h${reserve ? `, plus ${reserve} h the video adds today` : ''}.`);
}

// Approves every pending time-off request of the person on `page`, acting through `approver` (an Admin page).
export async function approvePendingTimeOff(page, approver) {
  const { requests = [] } = await rpc(page, 'timeOff/requestGetForUser', {});
  const pending = requests.filter((r) => r.status === 'pending');
  if (!pending.length) throw new Error('approveTimeOff: this person has no pending time-off request to approve.');
  for (const r of pending) {
    await rpc(approver, 'timeOff/requestApprove', { requestId: r.id });
    log(`Approved time-off request  ${String(r.dateFrom).slice(0, 10)} to ${String(r.dateTo).slice(0, 10)} (as you, the Admin).`);
  }
}

// Approves every pending reimbursement of the person on `page`, acting through `approver` (an Admin page),
// marking all its receipts as reviewed, the same as clicking Approve on Expenses.
export async function approvePendingReimbursements(page, approver) {
  const { adjustments: mine = [] } = await rpc(page, 'payrollAdjustment/listMine', { pageSize: 100 });
  const pending = mine.filter((a) => a.type === 'reimbursement' && a.status === 'pending');
  if (!pending.length) throw new Error('approveReimbursement: this person has no pending reimbursement to approve.');
  const { adjustments: all = [] } = await rpc(approver, 'payrollAdjustment/list', {});
  for (const p of pending) {
    const a = all.find((x) => x.id === p.id);
    if (!a) throw new Error(`approveReimbursement: couldn't find "${p.description}" in the Admin's Expenses list.`);
    await rpc(approver, 'payrollAdjustment/approve', { adjustmentId: a.id, expectedUpdatedAt: a.updatedAt, reviewedReceiptIds: a.receiptIds || [] });
    log(`Approved reimbursement  "${a.description}" (as you, the Admin).`);
  }
}
