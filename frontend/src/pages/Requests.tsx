// Correction requests raised by employees, for HR to answer.
import { Inbox } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Alert, Button, EmptyState, FormError, Loadable, Modal, PageHeader, RequestStatusBadge, SelectField, Tabs, TextAreaField } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { fmtDateTime, REQUEST_CATEGORY_LABEL, REQUEST_STATUS_LABEL } from '../lib/format.ts';
import { useAction, useLoad, useTitle } from '../lib/hooks.ts';
import { toast } from '../lib/toast.ts';
import type { CorrectionRequestDto, CorrectionRequestsResponse, RequestStatus } from '../types.ts';

type Filter = 'all' | RequestStatus;
const FILTERS: readonly Filter[] = ['all', 'open', 'in_review', 'resolved', 'rejected'];

function RespondDialog({ request, onClose, onSaved }: { request: CorrectionRequestDto; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState<RequestStatus>(request.status === 'open' ? 'in_review' : 'resolved');
  const [response, setResponse] = useState(request.response ?? '');
  const closing = status === 'resolved' || status === 'rejected';

  const save = useAction(async () => {
    await api.patch(`/requests/${request.id}`, { status, response });
    toast.success(`Marked the request of ${request.employeeName} as ${REQUEST_STATUS_LABEL[status].toLowerCase()}.`);
    onSaved();
  });

  return (
    <Modal
      title="Respond to request"
      description={`${request.employeeCode} ${request.employeeName}: ${request.subject}`}
      onClose={onClose}
      busy={save.busy}
      onSubmit={() => void save.run()}
      footer={
        <>
          <Button onClick={onClose} disabled={save.busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={save.busy}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError error={save.error} shown={['status', 'response']} />
        <p className="rounded-lg bg-sunken px-3 py-2.5 text-[13px] break-words whitespace-pre-line text-muted">{request.details}</p>
        <SelectField label="Status" value={status} onChange={(event) => setStatus(event.target.value as RequestStatus)} error={save.error?.fields.status} hint={closing ? 'A closed request cannot be changed afterwards.' : undefined}>
          <option value="in_review">In review</option>
          <option value="resolved">Resolved</option>
          <option value="rejected">Rejected</option>
        </SelectField>
        <TextAreaField
          label="Response to the employee"
          value={response}
          onChange={(event) => setResponse(event.target.value)}
          error={save.error?.fields.response}
          hint="The employee sees this on their requests page. Do not include full account or identity numbers."
          optional={!closing}
          maxLength={1000}
          rows={4}
        />
      </div>
    </Modal>
  );
}

export default function Requests() {
  useTitle('Correction requests');
  const [params, setParams] = useSearchParams();
  const filter: Filter = FILTERS.find((item) => item === params.get('status')) ?? 'all';
  const state = useLoad((signal) => api.get<CorrectionRequestsResponse>('/requests', { status: filter === 'all' ? '' : filter }, signal), [filter]);
  const [responding, setResponding] = useState<CorrectionRequestDto | null>(null);

  return (
    <>
      <PageHeader title="Correction requests" description="Requests from employees about their pay, attendance or details." />

      <div className="space-y-5">
        <Tabs
          label="Filter by status"
          value={filter}
          onChange={(next) => setParams(next === 'all' ? {} : { status: next }, { replace: true })}
          tabs={FILTERS.map((item) => ({ id: item, label: item === 'all' ? 'All' : REQUEST_STATUS_LABEL[item] }))}
        />

        <Loadable state={state} rows={6}>
          {(data) => (
            <div className="space-y-4">
              {data.openCount > 0 ? <Alert tone="info">{data.openCount === 1 ? '1 request still needs' : `${data.openCount} requests still need`} an answer (open or in review).</Alert> : null}
              {data.requests.length === 0 ? (
                <div className="card">
                  <EmptyState icon={Inbox} title={filter === 'all' ? 'No requests yet' : `No ${REQUEST_STATUS_LABEL[filter].toLowerCase()} requests`}>
                    Employees raise a request from their own pages when something on a payslip looks wrong.
                  </EmptyState>
                </div>
              ) : (
                <ul className="space-y-4">
                  {data.requests.map((request) => {
                    const closed = request.status === 'resolved' || request.status === 'rejected';
                    return (
                      <li key={request.id} className="card p-4 sm:p-5">
                        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                          <div className="min-w-0">
                            <h2 className="text-sm font-semibold break-words">{request.subject}</h2>
                            <p className="text-[13px] text-muted">
                              <span className="tnum">{request.employeeCode}</span> {request.employeeName} · {REQUEST_CATEGORY_LABEL[request.category]}
                              {request.periodLabel ? ` · ${request.periodLabel}` : ''}
                            </p>
                            <p className="text-xs text-subtle">Raised {fmtDateTime(request.createdAt)}</p>
                          </div>
                          <RequestStatusBadge status={request.status} />
                        </div>
                        <p className="mt-3 text-[13px] break-words whitespace-pre-line">{request.details}</p>
                        {request.response ? (
                          <div className="mt-3 rounded-lg bg-sunken px-3 py-2.5 text-[13px]">
                            <p className="font-semibold">
                              Response{request.handledByName ? ` from ${request.handledByName}` : ''}
                              {request.handledAt ? <span className="font-normal text-subtle"> · {fmtDateTime(request.handledAt)}</span> : null}
                            </p>
                            <p className="mt-0.5 break-words whitespace-pre-line text-muted">{request.response}</p>
                          </div>
                        ) : null}
                        {closed ? null : (
                          <div className="mt-3">
                            <Button size="sm" variant="primary" onClick={() => setResponding(request)}>
                              Respond<span className="sr-only"> to {request.employeeName}</span>
                            </Button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </Loadable>
      </div>

      {responding ? (
        <RespondDialog
          request={responding}
          onClose={() => setResponding(null)}
          onSaved={() => {
            setResponding(null);
            state.reload();
          }}
        />
      ) : null}
    </>
  );
}