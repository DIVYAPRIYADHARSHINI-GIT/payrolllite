// The demo company: fictional people, fictional banks, fictional figures.
// Nothing here describes a real person or organisation. Only the last four characters of account
// and identity numbers exist, exactly as in the rest of the application.
import type { AdjustmentType, DemoLogin, Gender, RequestCategory, RequestStatus, Role } from '../../api.ts';

export const DEMO_DOMAIN = 'northfield.example';

/** Passwords of the published demo logins. They are shown on the sign-in page while demo mode is on. */
export const DEMO_PASSWORDS: Record<Role, string> = {
  hr_admin: 'Admin@12345',
  finance: 'Finance@12345',
  employee: 'Employee@12345',
};

export const DEMO_COMPANY = {
  companyName: 'Northfield Systems Pvt. Ltd.',
  address: '4th Floor, Lakeview Tech Park, Outer Ring Road, Bengaluru 560103, Karnataka',
  payslipNote: 'Demo data: the company, the people and every figure on this payslip are fictional.',
  rounding: 'rupee' as const,
};

export const DEMO_DEPARTMENTS = [
  { code: 'ENG', name: 'Engineering' },
  { code: 'SAL', name: 'Sales' },
  { code: 'MKT', name: 'Marketing' },
  { code: 'FIN', name: 'Finance' },
  { code: 'HR', name: 'Human Resources' },
  { code: 'OPS', name: 'Operations' },
] as const;

export type DeptCode = (typeof DEMO_DEPARTMENTS)[number]['code'];

/** Fictional banks. The IFSC codes follow the real format but belong to no bank. */
export const DEMO_BANKS = [
  { name: 'Kaveri Bank', ifsc: 'KAVB0DEMO01' },
  { name: 'Deccan National Bank', ifsc: 'DNBK0DEMO02' },
  { name: 'Indus Valley Bank', ifsc: 'INVB0DEMO03' },
  { name: 'Nilgiri Co-operative Bank', ifsc: 'NILG0DEMO04' },
] as const;

export type DemoEmployee = {
  /** A short handle used inside the seed script. */
  key: string;
  name: string;
  department: DeptCode;
  designation: string;
  /** A fixed joining date, or a day in one of the four demo months (0 = the earliest). */
  joining: string | { month: 0 | 1 | 2 | 3; day: number };
  gender: Gender;
  location: string;
  /** Monthly amounts in rupees. */
  basic: number;
  hraPercent: 40 | 50;
  special: number;
  medical: boolean;
  tds: number;
  /** Gets a demo login with this role. */
  login?: Role;
};

// Order matters: employee codes (EMP0001, EMP0002, ...) are issued in this order.
export const DEMO_EMPLOYEES: DemoEmployee[] = [
  { key: 'arjun', name: 'Arjun Nair', department: 'ENG', designation: 'Engineering Director', joining: '2019-06-03', gender: 'male', location: 'Bengaluru', basic: 140_000, hraPercent: 50, special: 60_000, medical: true, tds: 52_000 },
  { key: 'kavya', name: 'Kavya Reddy', department: 'ENG', designation: 'Senior Software Engineer', joining: '2020-02-17', gender: 'female', location: 'Bengaluru', basic: 85_000, hraPercent: 40, special: 30_000, medical: true, tds: 19_500, login: 'employee' },
  { key: 'rahul', name: 'Rahul Verma', department: 'ENG', designation: 'Senior Software Engineer', joining: '2021-07-05', gender: 'male', location: 'Pune', basic: 80_000, hraPercent: 40, special: 28_000, medical: true, tds: 17_000 },
  { key: 'sneha', name: 'Sneha Kulkarni', department: 'ENG', designation: 'Software Engineer', joining: '2022-08-22', gender: 'female', location: 'Bengaluru', basic: 55_000, hraPercent: 40, special: 18_000, medical: true, tds: 7_200 },
  { key: 'imran', name: 'Imran Sheikh', department: 'ENG', designation: 'Software Engineer', joining: '2023-01-09', gender: 'male', location: 'Hyderabad', basic: 52_000, hraPercent: 40, special: 16_000, medical: true, tds: 6_000 },
  { key: 'divya', name: 'Divya Menon', department: 'ENG', designation: 'QA Engineer', joining: '2023-06-12', gender: 'female', location: 'Bengaluru', basic: 42_000, hraPercent: 40, special: 12_000, medical: true, tds: 3_200, login: 'employee' },
  { key: 'karthik', name: 'Karthik Subramanian', department: 'ENG', designation: 'DevOps Engineer', joining: '2022-03-14', gender: 'male', location: 'Chennai', basic: 60_000, hraPercent: 40, special: 20_000, medical: true, tds: 9_000 },
  { key: 'vikram', name: 'Vikram Singh', department: 'SAL', designation: 'Sales Manager', joining: '2020-09-01', gender: 'male', location: 'Bengaluru', basic: 75_000, hraPercent: 50, special: 25_000, medical: true, tds: 16_000 },
  { key: 'pooja', name: 'Pooja Sharma', department: 'SAL', designation: 'Account Executive', joining: '2022-11-07', gender: 'female', location: 'Bengaluru', basic: 38_000, hraPercent: 40, special: 10_000, medical: false, tds: 1_800, login: 'employee' },
  { key: 'aditya', name: 'Aditya Rao', department: 'SAL', designation: 'Account Executive', joining: '2024-04-15', gender: 'male', location: 'Hyderabad', basic: 35_000, hraPercent: 40, special: 9_000, medical: false, tds: 1_200 },
  { key: 'meera', name: 'Meera Pillai', department: 'SAL', designation: 'Sales Development Representative', joining: '2025-02-03', gender: 'female', location: 'Bengaluru', basic: 26_000, hraPercent: 40, special: 6_000, medical: false, tds: 0 },
  { key: 'tanvi', name: 'Tanvi Desai', department: 'MKT', designation: 'Marketing Manager', joining: '2021-01-18', gender: 'female', location: 'Bengaluru', basic: 68_000, hraPercent: 40, special: 22_000, medical: true, tds: 12_000 },
  { key: 'rohan', name: 'Rohan Gupta', department: 'MKT', designation: 'Content Specialist', joining: '2023-09-04', gender: 'male', location: 'Remote', basic: 34_000, hraPercent: 40, special: 9_000, medical: false, tds: 1_000 },
  { key: 'aisha', name: 'Aisha Khan', department: 'MKT', designation: 'Visual Designer', joining: '2024-07-22', gender: 'female', location: 'Bengaluru', basic: 36_000, hraPercent: 40, special: 9_500, medical: false, tds: 1_400 },
  { key: 'rohit', name: 'Rohit Mehta', department: 'FIN', designation: 'Finance Manager', joining: '2019-11-11', gender: 'male', location: 'Bengaluru', basic: 90_000, hraPercent: 50, special: 32_000, medical: true, tds: 24_000, login: 'finance' },
  { key: 'lakshmi', name: 'Lakshmi Narayanan', department: 'FIN', designation: 'Senior Accountant', joining: '2021-05-24', gender: 'female', location: 'Chennai', basic: 48_000, hraPercent: 40, special: 14_000, medical: true, tds: 4_800 },
  { key: 'farhan', name: 'Farhan Ali', department: 'FIN', designation: 'Accounts Executive', joining: '2024-01-08', gender: 'male', location: 'Bengaluru', basic: 28_000, hraPercent: 40, special: 7_000, medical: false, tds: 0 },
  { key: 'ananya', name: 'Ananya Iyer', department: 'HR', designation: 'HR Manager', joining: '2020-04-06', gender: 'female', location: 'Bengaluru', basic: 72_000, hraPercent: 50, special: 24_000, medical: true, tds: 15_000, login: 'hr_admin' },
  { key: 'suresh', name: 'Suresh Babu', department: 'HR', designation: 'HR Executive', joining: '2023-03-20', gender: 'male', location: 'Bengaluru', basic: 32_000, hraPercent: 40, special: 8_000, medical: false, tds: 600 },
  { key: 'priya', name: 'Priya Chatterjee', department: 'HR', designation: 'Talent Partner', joining: '2022-06-13', gender: 'female', location: 'Remote', basic: 40_000, hraPercent: 40, special: 11_000, medical: true, tds: 2_500 },
  { key: 'manoj', name: 'Manoj Kumar', department: 'OPS', designation: 'Operations Manager', joining: '2019-08-19', gender: 'male', location: 'Bengaluru', basic: 65_000, hraPercent: 40, special: 21_000, medical: true, tds: 11_000 },
  { key: 'deepa', name: 'Deepa Thomas', department: 'OPS', designation: 'Office Administrator', joining: '2021-10-04', gender: 'female', location: 'Bengaluru', basic: 30_000, hraPercent: 40, special: 8_000, medical: false, tds: 0 },
  { key: 'sanjay', name: 'Sanjay Patil', department: 'OPS', designation: 'IT Support Engineer', joining: '2023-11-27', gender: 'male', location: 'Pune', basic: 33_000, hraPercent: 40, special: 8_500, medical: false, tds: 800 },
  { key: 'gita', name: 'Gita Bose', department: 'OPS', designation: 'Operations Associate', joining: '2025-06-02', gender: 'female', location: 'Bengaluru', basic: 22_000, hraPercent: 40, special: 5_000, medical: false, tds: 0 },
  // Joins part-way through the second demo month, so her first payslip is paid for part of a month.
  { key: 'neha', name: 'Neha Joshi', department: 'ENG', designation: 'Associate Software Engineer', joining: { month: 1, day: 10 }, gender: 'female', location: 'Bengaluru', basic: 30_000, hraPercent: 40, special: 8_000, medical: false, tds: 0 },
];

/** On leave of absence: listed, but skipped by every payroll run with a note saying why. */
export const DEMO_INACTIVE = 'priya';
/** Leaves on this day of the third demo month and is paid for the days worked. */
export const DEMO_EXIT = { key: 'sanjay', month: 2 as const, day: 18 };

/** Pay rises that start in the third demo month, which gives these people a revision history. */
export const DEMO_RAISES = [
  { key: 'sneha', basic: 60_000, special: 20_000, tds: 8_500, designation: 'Software Engineer II', reason: 'Annual appraisal: promoted to Software Engineer II' },
  { key: 'pooja', basic: 41_000, special: 11_000, tds: 2_300, designation: null, reason: 'Annual appraisal: exceeded sales target' },
  { key: 'deepa', basic: 32_000, special: 8_500, tds: 0, designation: null, reason: 'Annual appraisal' },
];

export type DemoAttendance = { key: string; paid?: number; unpaid?: number; absent?: number; note?: string };
export type DemoAdjustment = {
  key: string;
  type: AdjustmentType;
  rupees: number;
  paise?: number;
  note: string;
  /** Use this person's loss-of-pay amount of an earlier demo month as the amount (a refund of that loss of pay). */
  lopRefundOf?: 0 | 1 | 2;
};

/** Attendance and one-time amounts of the four demo months (0 = the earliest, 3 = the one waiting for approval). */
export const DEMO_MONTHS: { attendance: DemoAttendance[]; adjustments: DemoAdjustment[]; notes: string | null }[] = [
  {
    notes: null,
    attendance: [
      { key: 'kavya', paid: 1 },
      { key: 'imran', unpaid: 2, note: 'Leave without pay' },
      { key: 'rohan', absent: 1 },
      { key: 'deepa', paid: 2 },
      { key: 'gita', absent: 0.5, note: 'Half day absent' },
    ],
    adjustments: [
      { key: 'vikram', type: 'reimbursement', rupees: 4_850, note: 'Client travel, Pune' },
      { key: 'karthik', type: 'reimbursement', rupees: 1_499, note: 'Home internet' },
      { key: 'manoj', type: 'loan_recovery', rupees: 5_000, note: 'Staff loan, instalment 1 of 4' },
      { key: 'aditya', type: 'bonus', rupees: 7_500, note: 'Quarterly sales incentive' },
    ],
  },
  {
    notes: null,
    attendance: [
      { key: 'divya', paid: 3 },
      { key: 'aditya', unpaid: 1, note: 'Leave without pay' },
      { key: 'farhan', absent: 2 },
      { key: 'kavya', unpaid: 1, note: 'Leave without pay' },
      { key: 'suresh', paid: 1 },
    ],
    adjustments: [
      { key: 'manoj', type: 'loan_recovery', rupees: 5_000, note: 'Staff loan, instalment 2 of 4' },
      { key: 'tanvi', type: 'reimbursement', rupees: 3_200, note: 'Event stall materials' },
      { key: 'neha', type: 'other_earning', rupees: 2_000, note: 'Joining kit allowance' },
      { key: 'gita', type: 'advance_recovery', rupees: 3_000, note: 'Salary advance recovered' },
    ],
  },
  {
    notes: 'Includes festival bonuses and the appraisal revisions.',
    attendance: [
      { key: 'rahul', paid: 2 },
      { key: 'meera', absent: 1.5 },
      { key: 'sanjay', paid: 1 },
      { key: 'lakshmi', unpaid: 0.5, note: 'Half day leave without pay' },
    ],
    adjustments: [
      { key: 'sneha', type: 'arrears', rupees: 9_000, note: 'Appraisal applies from last month: difference paid as arrears' },
      { key: 'kavya', type: 'arrears', rupees: 0, lopRefundOf: 1, note: 'Loss of pay of last month reversed (approved leave)' },
      { key: 'manoj', type: 'loan_recovery', rupees: 5_000, note: 'Staff loan, instalment 3 of 4' },
      { key: 'meera', type: 'bonus', rupees: 5_000, note: 'Festival bonus' },
      { key: 'farhan', type: 'bonus', rupees: 5_000, note: 'Festival bonus' },
      { key: 'suresh', type: 'bonus', rupees: 5_000, note: 'Festival bonus' },
      { key: 'deepa', type: 'bonus', rupees: 5_000, note: 'Festival bonus' },
      { key: 'gita', type: 'bonus', rupees: 5_000, note: 'Festival bonus' },
      { key: 'kavya', type: 'reimbursement', rupees: 2_350, paise: 50, note: 'Conference travel' },
      { key: 'sanjay', type: 'other_deduction', rupees: 1_200, note: 'Laptop charger not returned' },
    ],
  },
  {
    notes: 'Ready for Finance approval.',
    attendance: [
      { key: 'imran', paid: 1 },
      { key: 'pooja', unpaid: 1, note: 'Leave without pay' },
      { key: 'gita', absent: 1 },
      { key: 'tanvi', paid: 2 },
      { key: 'karthik', paid: 0.5 },
    ],
    adjustments: [
      { key: 'manoj', type: 'loan_recovery', rupees: 5_000, note: 'Staff loan, instalment 4 of 4' },
      { key: 'kavya', type: 'bonus', rupees: 12_000, note: 'Spot award' },
      { key: 'vikram', type: 'reimbursement', rupees: 6_120, note: 'Client travel, Hyderabad' },
      { key: 'lakshmi', type: 'reimbursement', rupees: 980, note: 'Courier charges' },
    ],
  },
];

export type DemoRequest = {
  key: string;
  /** When it was raised: a day in one of the released demo months, or a number of hours before the data is loaded. */
  when: { month: 0 | 1 | 2; day: number } | { hoursAgo: number };
  /** The demo month the request is about, if any. */
  about: 0 | 1 | 2 | 3 | null;
  category: RequestCategory;
  subject: string;
  details: string;
  status: RequestStatus;
  response: string | null;
};

export const DEMO_REQUESTS: DemoRequest[] = [
  {
    key: 'kavya',
    when: { month: 2, day: 2 },
    about: 1,
    category: 'attendance',
    subject: 'Marked unpaid on an approved leave day',
    details: 'I was marked on leave without pay for one day last month, but it was an approved casual leave. Please check and correct it.',
    status: 'resolved',
    response: 'Checked with your manager: the leave was approved. The one day of loss of pay is paid back as arrears in this month’s payroll.',
  },
  {
    key: 'pooja',
    when: { hoursAgo: 27 },
    about: null,
    category: 'bank',
    subject: 'Salary account changed',
    details: 'I have moved my salary account to another bank. The new account ends with 4417. Please update it before the next payroll.',
    status: 'open',
    response: null,
  },
  {
    key: 'divya',
    when: { hoursAgo: 5 },
    about: 2,
    category: 'deduction',
    subject: 'PF deduction is lower than 12% of my Basic',
    details: 'My payslip shows a provident fund deduction of 1,800 rupees, but 12% of my Basic salary would be 5,040 rupees. Is the lower amount correct?',
    status: 'in_review',
    response: null,
  },
];

const slug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '');

export const demoEmail = (name: string): string => `${slug(name)}@${DEMO_DOMAIN}`;

function loginOf(role: Role, label: string): DemoLogin {
  const person = DEMO_EMPLOYEES.find((employee) => employee.login === role);
  if (!person) throw new Error(`The demo data has no ${role} login`);
  return { role, label, name: person.name, email: demoEmail(person.name), password: DEMO_PASSWORDS[role] };
}

/** One login per role, shown on the sign-in page while demo mode is on. */
export const DEMO_LOGINS: DemoLogin[] = [loginOf('hr_admin', 'HR Admin'), loginOf('finance', 'Finance'), loginOf('employee', 'Employee')];
