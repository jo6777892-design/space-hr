export type AppRole = 'owner' | 'hr' | 'accountant' | 'manager' | 'employee' | 'cashier';
export type AttendanceStatus = 'present' | 'late' | 'absent' | 'missing_punch' | 'leave';
export type RequestStatus = 'pending' | 'approved' | 'rejected';
export type AdjustmentType = 'bonus' | 'penalty' | 'deduction';
export type PayrollStatus = 'draft' | 'approved' | 'paid';
export type CompanyStatus = 'active' | 'trial' | 'suspended' | 'pending';
export type SubscriptionStatus = 'trial' | 'active' | 'expired' | 'suspended';
export type BillingCycle = 'monthly' | 'annual';
export type HrRequestType =
  | 'permission'
  | 'overtime'
  | 'loan'
  | 'salary_certificate'
  | 'remote_work'
  | 'other';

export interface Company {
  id: string;
  name: string;
  code: string;
  timezone: string;
  hr_notification_email: string | null;
  status?: CompanyStatus;
  is_platform_owner_company?: boolean;
  owner_profile_id?: string | null;
  logo_url?: string | null;
  phone?: string | null;
  country?: string | null;
  created_at: string;
}

export interface Branch {
  id: string;
  company_id: string;
  name: string;
  code: string;
  address: string | null;
  phone: string | null;
  geofence_lat: number | null;
  geofence_lng: number | null;
  geofence_radius_m: number;
  require_geofence: boolean;
  logo_path?: string | null;
  is_active: boolean;
  created_at: string;
}

export interface WifiDevice {
  id: string;
  company_id: string;
  branch_id: string | null;
  name: string;
  bssid: string;
  location_label: string | null;
  is_active: boolean;
  created_at: string;
}

export interface Profile {
  id: string;
  company_id: string;
  branch_id?: string | null;
  role: AppRole;
  full_name: string;
  email: string;
  locale: 'ar' | 'en';
  created_at: string;
}

export interface Department {
  id: string;
  company_id: string;
  branch_id?: string | null;
  name: string;
  manager_profile_id: string | null;
  created_at: string;
}

export interface Shift {
  id: string;
  company_id: string;
  name: string;
  start_time: string;
  end_time: string;
  grace_minutes: number;
  created_at: string;
}

export interface Employee {
  id: string;
  company_id: string;
  branch_id?: string | null;
  profile_id: string | null;
  department_id: string | null;
  shift_id: string | null;
  employee_code: string;
  full_name: string;
  job_title: string;
  phone: string | null;
  hire_date: string;
  is_active: boolean;
  created_at: string;
}

export interface EmployeeCompensation {
  id: string;
  company_id: string;
  employee_id: string;
  base_salary: number;
  monthly_bonus?: number;
  currency: string;
  effective_date: string;
  updated_at: string;
}

export interface AttendanceLog {
  id: string;
  company_id: string;
  branch_id?: string | null;
  employee_id: string;
  work_date: string;
  check_in: string | null;
  check_out: string | null;
  status: AttendanceStatus;
  late_minutes: number;
  notes: string | null;
  check_in_method?: string;
  created_at: string;
}

export interface LeaveRequest {
  id: string;
  company_id: string;
  employee_id: string;
  leave_type: string;
  start_date: string;
  end_date: string;
  days_count: number;
  reason: string | null;
  medical_certificate_path: string | null;
  status: RequestStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface HrRequest {
  id: string;
  company_id: string;
  branch_id: string | null;
  employee_id: string;
  request_type: HrRequestType;
  title: string;
  details: string | null;
  request_date: string;
  amount: number | null;
  hours_count: number | null;
  status: RequestStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  created_at: string;
}

export interface EmployeeDocument {
  id: string;
  company_id: string;
  branch_id: string | null;
  employee_id: string;
  doc_type: 'national_id' | 'contract' | 'certificate' | 'cv' | 'medical' | 'other';
  title: string;
  file_path: string;
  file_size: number | null;
  mime_type: string | null;
  status: 'pending' | 'verified' | 'rejected';
  reviewed_by: string | null;
  reviewed_at: string | null;
  notes: string | null;
  created_at: string;
}

export interface LeaveBalance {
  id: string;
  company_id: string;
  employee_id: string;
  year: number;
  annual_total: number;
  annual_used: number;
  sick_total: number;
  sick_used: number;
  casual_total: number;
  casual_used: number;
}

export interface PayrollAdjustment {
  id: string;
  company_id: string;
  employee_id: string;
  adjustment_type: AdjustmentType;
  amount: number;
  reason: string;
  effective_date: string;
  created_by: string | null;
  created_at: string;
}

export interface PayrollRun {
  id: string;
  company_id: string;
  period_year: number;
  period_month: number;
  status: PayrollStatus;
  created_by: string | null;
  created_at: string;
}

export interface PayrollItem {
  id: string;
  company_id: string;
  payroll_run_id: string;
  employee_id: string;
  base_salary: number;
  total_bonuses: number;
  total_penalties: number;
  total_deductions: number;
  net_salary: number;
  notes: string | null;
  created_at: string;
  working_days?: number;
  worked_hours?: number;
  scheduled_hours?: number;
  absence_days?: number;
  attendance_deduction?: number;
  violation_deduction?: number;
  details?: Partial<PayrollCalcRow>;
}

/** One row of the calculate_payroll RPC. */
export interface PayrollCalcRow {
  employee_id: string;
  full_name: string;
  employee_code: string;
  base_salary: number;
  working_days: number;
  daily_rate: number;
  hourly_rate: number;
  scheduled_hours: number;
  worked_hours: number;
  short_hours: number;
  short_hours_deduction: number;
  leave_days: number;
  absence_days: number;
  absence_deduction: number;
  warnings_count: number;
  violation_deduction_days: number;
  violation_deduction: number;
  not_employed_days: number;
  not_employed_deduction: number;
  overtime_hours: number;
  overtime_pending_hours: number;
  overtime_amount: number;
  monthly_bonus: number;
  target_bonus: number;
  advance_deduction: number;
  bonuses: number;
  penalties: number;
  manual_deductions: number;
  total_deductions: number;
  net_salary: number;
}

export interface OvertimeRequest {
  id: string;
  company_id: string;
  employee_id: string;
  work_date: string;
  shift_end: string;
  check_out: string | null;
  total_minutes: number;
  payable_minutes: number;
  status: 'pending' | 'approved' | 'rejected' | 'void';
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  created_at: string;
}

export interface BranchLocationChange {
  id: string;
  company_id: string;
  branch_id: string;
  lat: number;
  lng: number;
  radius_m: number;
  reason: string | null;
  requested_by: string | null;
  status: 'applied' | 'pending' | 'approved' | 'rejected';
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  created_at: string;
}

export interface BranchSalesTarget {
  id: string;
  company_id: string;
  branch_id: string;
  period_year: number;
  period_month: number;
  target_amount: number;
  set_by: string | null;
  updated_at: string;
}

export interface BranchSalesEntry {
  id: string;
  company_id: string;
  branch_id: string;
  sale_date: string;
  amount: number;
  notes: string | null;
  entered_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export type BonusKind = 'attendance' | 'target' | 'manager';

export interface BonusComponent {
  id: string;
  company_id: string;
  name: string;
  kind: BonusKind;
  weight: number;
  sort_order: number;
  is_active: boolean;
}

export interface BonusBreakdownRow {
  employee_id: string;
  full_name: string;
  monthly_bonus: number | null;
  component_id: string;
  name: string;
  kind: BonusKind;
  weight: number;
  score: number;
  amount: number | null;
  scored: boolean;
}

export interface SalaryAdvance {
  id: string;
  company_id: string;
  employee_id: string;
  amount: number;
  reason: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled';
  requested_at: string;
  expires_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  deduct_year: number | null;
  deduct_month: number | null;
}

export interface UserDevice {
  id: string;
  company_id: string;
  profile_id: string;
  device_id: string;
  device_label: string | null;
  status: 'active' | 'pending' | 'rejected' | 'revoked';
  requested_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  last_seen_at: string;
}

export type PaymentMethod = 'bank' | 'wallet' | 'instapay' | 'cash';

export interface EmployeeBankAccount {
  employee_id: string;
  company_id: string;
  payment_method: PaymentMethod;
  bank_name: string | null;
  account_holder: string | null;
  account_number: string | null;
  iban: string | null;
  swift_code: string | null;
  wallet_number: string | null;
  updated_at: string;
}

export interface SalaryTransferRow {
  employee_id: string;
  employee_code: string;
  full_name: string;
  payment_method: PaymentMethod;
  bank_name: string | null;
  account_holder: string | null;
  account_number: string | null;
  iban: string | null;
  swift_code: string | null;
  wallet_number: string | null;
  net_salary: number;
  run_status: string;
}

export interface Integration {
  id: string;
  company_id: string;
  provider: 'odoo' | 'webhook';
  name: string;
  base_url: string;
  odoo_database: string | null;
  username: string | null;
  settings: Record<string, string>;
  is_active: boolean;
  last_sync_at: string | null;
  last_status: string | null;
  last_message: string | null;
  created_at: string;
}

export interface IntegrationRun {
  id: string;
  integration_id: string;
  action: string;
  status: 'success' | 'error';
  message: string | null;
  created_at: string;
}

export type ViolationType = 'late' | 'missing_punch' | 'absence';

export interface AttendanceViolation {
  id: string;
  company_id: string;
  employee_id: string;
  work_date: string;
  violation_type: ViolationType;
  occurrence_no: number;
  action: 'warning' | 'deduction';
  deduction_days: number;
  late_minutes: number | null;
  status: 'active' | 'waived' | 'void';
  waived_by: string | null;
  waived_at: string | null;
  waive_reason: string | null;
  created_at: string;
}

export interface PayrollPolicy {
  company_id: string;
  violations_enabled: boolean;
  late_threshold_minutes: number;
  late_warning_limit: number;
  missing_punch_warning_limit: number;
  repeat_penalty_days: number;
  absence_penalty_days: number;
  deduct_short_hours: boolean;
  weekend_days: number[];
  overtime_enabled: boolean;
  overtime_threshold_minutes: number;
  overtime_rate: number;
  overtime_max_hours: number;
}

export interface NotificationItem {
  id: string;
  company_id: string;
  recipient_profile_id: string;
  title: string;
  body: string;
  is_read: boolean;
  created_at: string;
}

export interface SubscriptionPlan {
  id: string;
  code: string;
  name_ar: string;
  name_en: string;
  description_ar: string | null;
  description_en: string | null;
  monthly_price: number;
  annual_price: number;
  currency: string;
  max_employees: number | null;
  max_branches: number | null;
  features: string[];
  is_active: boolean;
  sort_order: number;
  is_custom_price?: boolean;
  updated_at?: string;
}

export interface CompanySubscription {
  id: string;
  company_id: string;
  plan_id: string;
  billing_cycle: BillingCycle;
  status: SubscriptionStatus;
  starts_at: string;
  ends_at: string;
  max_employees_override: number | null;
  auto_renew: boolean;
  payment_provider: string;
  subscription_plans?: SubscriptionPlan;
}

export interface CompanyRegistrationRequest {
  id: string;
  company_name: string;
  company_code: string;
  admin_name: string;
  admin_email: string;
  phone: string | null;
  branch_name: string;
  plan_code: string;
  notes: string | null;
  status: RequestStatus;
  rejection_reason: string | null;
  created_at: string;
}

export interface AuditLog {
  id: string;
  company_id: string | null;
  actor_profile_id: string | null;
  actor_email: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface EmployeeSchedule {
  id: string;
  company_id: string;
  employee_id: string;
  work_date: string;
  shift_id: string | null;
  is_day_off: boolean;
  notes: string | null;
  updated_by: string | null;
  updated_at: string;
}

export interface ScheduleChangeItem {
  employee_id: string;
  work_date: string;
  shift_id: string | null;
  is_day_off: boolean;
  action?: 'shift' | 'day_off' | 'clear';
}

export interface ScheduleChangeRequest {
  id: string;
  company_id: string;
  requested_by: string | null;
  requester_role: string | null;
  items: ScheduleChangeItem[];
  reason: string | null;
  status: RequestStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  created_at: string;
}

export interface ScheduleChangeLog {
  id: string;
  company_id: string;
  employee_id: string;
  work_date: string;
  old_shift_id: string | null;
  old_day_off: boolean | null;
  new_shift_id: string | null;
  new_day_off: boolean | null;
  request_id: string | null;
  requested_by: string | null;
  approved_by: string | null;
  created_at: string;
}