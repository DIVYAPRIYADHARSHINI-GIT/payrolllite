// The dashboard for HR and Finance: this month's payroll cost, headcount, the cost trend,
// the split by department and what is waiting for someone.
import type { DashboardResponse } from '../api.ts';
import { today } from '../context.ts';
import { auditRepo } from '../db/repositories/audit.repo.ts';
import { employeeRepo } from '../db/repositories/employee.repo.ts';
import { reportRepo } from '../db/repositories/report.repo.ts';
import { requestRepo } from '../db/repositories/request.repo.ts';
import { runRepo, type RunRow } from '../db/repositories/run.repo.ts';
import { addMonths, periodEnd, periodLabel, periodOf, periodShortLabel, periodStart } from '../lib/dates.ts';
import { auditDto, toPeriod } from './mappers.ts';

const TREND_MONTHS = 12;
const cost = (run: RunRow): number => run.gross_paise + run.reimbursement_paise;

export async function getDashboard(now: Date): Promise<DashboardResponse> {
  const day = today(now);
  const currentPeriod = periodOf(day);

  // Independent reads, outside any transaction, so they can use separate connections.
  const [calculated, headcount, inProgress, openRequests, recent] = await Promise.all([
    runRepo.calculated(TREND_MONTHS + 1),
    employeeRepo.headcount(periodStart(currentPeriod), periodEnd(currentPeriod)),
    runRepo.byStatus(['draft', 'preview', 'locked', 'approved']),
    requestRepo.openCount(),
    auditRepo.recent(8),
  ]);

  // The run of the current month when it is calculated, otherwise the latest calculated run.
  const headlineRun = calculated.find((run) => toPeriod(run.period) === currentPeriod) ?? calculated[0];
  let headline: DashboardResponse['headline'] = null;
  let departmentSplit: DashboardResponse['departmentSplit'] = [];
  if (headlineRun) {
    const period = toPeriod(headlineRun.period);
    const previousRun = calculated.find((run) => toPeriod(run.period) === addMonths(period, -1));
    const total = cost(headlineRun);
    const before = previousRun ? cost(previousRun) : 0;
    headline = {
      runId: headlineRun.id,
      period,
      label: periodLabel(period),
      status: headlineRun.status,
      isCurrentMonth: period === currentPeriod,
      employeeCount: headlineRun.employee_count,
      grossPaise: headlineRun.gross_paise,
      deductionPaise: headlineRun.deduction_paise,
      reimbursementPaise: headlineRun.reimbursement_paise,
      netPaise: headlineRun.net_paise,
      costPaise: total,
      previous: previousRun ? { period: toPeriod(previousRun.period), label: periodLabel(toPeriod(previousRun.period)), costPaise: before } : null,
      changePercent: previousRun && before > 0 ? Math.round(((total - before) * 1000) / before) / 10 : null,
    };
    const split = await reportRepo.departmentSplit(headlineRun.id);
    const splitTotal = split.reduce((sum, row) => sum + row.cost_paise, 0);
    departmentSplit = split.map((row) => ({
      departmentName: row.department_name,
      employeeCount: row.employees,
      costPaise: row.cost_paise,
      sharePercent: splitTotal > 0 ? Math.round((row.cost_paise * 1000) / splitTotal) / 10 : 0,
    }));
  }

  return {
    today: day,
    currentPeriod,
    headline,
    headcount: {
      active: headcount.active,
      inactive: headcount.inactive,
      exited: headcount.exited,
      total: headcount.total,
      joinedThisMonth: headcount.joined_in_month,
      exitedThisMonth: headcount.exited_in_month,
    },
    trend: calculated
      .slice(0, TREND_MONTHS)
      .reverse()
      .map((run) => {
        const period = toPeriod(run.period);
        return {
          period,
          label: periodShortLabel(period),
          status: run.status,
          employeeCount: run.employee_count,
          grossPaise: run.gross_paise,
          deductionPaise: run.deduction_paise,
          netPaise: run.net_paise,
          costPaise: cost(run),
        };
      }),
    departmentSplit,
    pendingApprovals: inProgress
      .filter((run) => run.status === 'locked')
      .map((run) => {
        const period = toPeriod(run.period);
        return { runId: run.id, period, label: periodLabel(period), employeeCount: run.employee_count, netPaise: run.net_paise, costPaise: cost(run), lockedAt: run.locked_at, lockedByName: run.locked_by_name };
      }),
    workInProgress: inProgress
      .filter((run) => run.status !== 'locked')
      .map((run) => {
        const period = toPeriod(run.period);
        return { runId: run.id, period, label: periodLabel(period), status: run.status };
      }),
    openRequests,
    recentActivity: recent.map(auditDto),
  };
}
