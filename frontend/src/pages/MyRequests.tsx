// An employee's own correction requests, and the form to raise a new one.
import { Inbox, Plus } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Alert, Button, EmptyState, FormError, Loadable, Modal, PageHeader, RequestStatusBadge, SelectField, TextAreaField, TextField } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { addMonths, currentPeriod, fmtDateTime, monthRange, periodLabel, REQUEST_CATEGORY_LABEL } from '../lib/format.ts';
import { useAction, useLoad, useTitle } from '../lib/hooks.ts';
import { useUser } from '../lib/session.tsx';
import { toast } from '../lib/toast.ts';
import type { CorrectionRequestsResponse, RequestCategory } from '../types.ts';

const CATEGORIES = Object.keys(REQUEST_CATEGORY_LABEL) as RequestCategory[];

function NewRequestDialog({ period: initialPeriod, onClose, onSaved }: { period: string; onClose: () => void; onSaved: () => void }) {
  const now = currentPeriod();
  const months = monthRange(addMonths(now, -23), now);
  const [category, setCategory] = useState<RequestCategory>(initialPeriod ? 'salary' : 'attendance');
  const [period, setPeriod] = useState(months.includes(initialPeriod) ? initialPeriod : '');
  const [subject, setSubject] = useState('');
  const [details, setDetails] = useState('');

  const save = useAction(async () => {
    await api.post('/me/requests', { category, period: period || null, subject, details });
    toast.success('Your request was sent to HR.');
    onSaved();
  });
  const fields = save.error?.fields ?? {};

  return (
    <Modal
      title="Raise a correction request"
      description="HR reads every request and answers on this page."
      size="lg"
      onClose={onClose}
      busy={save.busy}
      onSubmit={() => void save.run()}
      footer={
        <>
          <Button onClick={onClose} disabled={save.busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={save.busy}>
            Send request
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError error={save.error} shown={['category', 'period', 'subject', 'details']} />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="What is it about?" value={category} onChange={(event) => setCategory(event.target.value as RequestCategory)} error={fields.category}>
            {CATEGORIES.map((item) => (
              <option key={item} value={item}>
                {REQUEST_CATEGORY_LABEL[item]}
              </option>
            ))}
          </SelectField>
          <SelectField label="Payroll month" value={period} onChange={(event) => setPeriod(event.target.value)} error={fields.period} hint="Leave empty when it is not about one month." optional>
            <option value="">Not about one month</option>
            {months.map((month) => (
              <option key={month} value={month}>
                {periodLabel(month)}
              </option>
            ))}
          </SelectField>
        </div>
        <TextField label="Subject" value={subject} onChange={(event) => setSubject(event.target.value)} error={fields.subject} maxLength={120} placeholder="For example: Marked absent on an approved leave day" required autoFocus />
        <TextAreaField
          label="Details"
          value={details}
          onChange={(event) => setDetails(event.target.value)}
          error={fields.details}
          hint="Say what is wrong and what it should be. Never type a full bank account, PAN or Aadhaar number here; the last 4 digits are enough."
          maxLength={2000}
          rows={5}
          required
        />
      </div>
    </Modal>
  );
}

export default function MyRequests() {
  useTitle('My requests');
  const user = useUser();
  const [params, setParams] = useSearchParams();
  const state = useLoad((signal) => api.get<CorrectionRequestsResponse>('/me/requests', undefined, signal), []);
  const linked = user.employeeId !== null;
  const creating = linked && params.get('new') === '1';
  const close = (): void => setParams({}, { replace: true });

  return (
    <>
      <PageHeader
        title="My requests"
        description="Ask HR to correct something on a payslip, your attendance or your details."
        actions={
          linked ? (
            <Button variant="primary" icon={Plus} onClick={() => setParams({ new: '1' }, { replace: true })}>
              New request
            </Button>
          ) : null
        }
      />

      {linked ? null : (
        <Alert tone="info" className="mb-5">
          This login is not linked to an employee record, so there is nothing to raise a request about. An HR Admin can link it under Settings, Logins.
        </Alert>
      )}

      <Loadable state={state} rows={5}>
        {(data) =>
          data.requests.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={Inbox}
                title="You have not raised any request"
                action={
                  linked ? (
                    <Button variant="primary" icon={Plus} onClick={() => setParams({ new: '1' }, { replace: true })}>
                      New request
                    </Button>
                  ) : undefined
                }
              >
                When something on a payslip looks wrong, raise a request and HR will answer it here.
              </EmptyState>
            </div>
          ) : (
            <ul className="space-y-4">
              {data.requests.map((request) => (
                <li key={request.id} className="card p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold break-words">{request.subject}</h2>
                      <p className="text-[13px] text-muted">
                        {REQUEST_CATEGORY_LABEL[request.category]}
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
                        Response from HR
                        {request.handledAt ? <span className="font-normal text-subtle"> · {fmtDateTime(request.handledAt)}</span> : null}
                      </p>
                      <p className="mt-0.5 break-words whitespace-pre-line text-muted">{request.response}</p>
                    </div>
                  ) : (
                    <p className="mt-3 text-xs text-subtle">{request.status === 'in_review' ? 'HR is looking into this.' : 'Waiting for HR to answer.'}</p>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </Loadable>

      {creating ? (
        <NewRequestDialog
          period={params.get('period') ?? ''}
          onClose={close}
          onSaved={() => {
            close();
            state.reload();
          }}
        />
      ) : null}
    </>
  );
}