// 🏢 Resolve the client's company billing details for invoice emails.
//
// Company info can be stored in three places:
//  - the order   (custom orders: isRegisterAsCompany / companyName / ICO / DIC / IC_DPH)
//  - the payment (checkout form: same field names)
//  - the client's profile (role 'company': companyName / ico / dic / ic_dph)
//
// The purchase is treated as a company purchase when the order or the payment is
// flagged as company, or the client account itself is a company. Each field is
// taken from the first source that has it (order → payment → profile).

type CompanySource = {
  isRegisterAsCompany?: boolean | null;
  companyName?: string | null;
  ICO?: string | null;
  DIC?: string | null;
  IC_DPH?: string | null;
} | null | undefined;

type CompanyProfile = {
  role?: string | null;
  companyName?: string | null;
  ico?: string | null;
  dic?: string | null;
  ic_dph?: string | null;
} | null | undefined;

export type CompanyBilling = {
  isRegisterAsCompany: boolean;
  companyName?: string;
  ICO?: string;
  DIC?: string;
  IC_DPH?: string;
};

const firstFilled = (...values: (string | null | undefined)[]) =>
  values.map((v) => (typeof v === 'string' ? v.trim() : v)).find((v) => !!v) || undefined;

export const resolveCompanyBilling = (
  order: CompanySource,
  payment: CompanySource,
  client: CompanyProfile,
): CompanyBilling => {
  const isCompanyAccount = client?.role === 'company';
  const isRegisterAsCompany =
    !!order?.isRegisterAsCompany || !!payment?.isRegisterAsCompany || isCompanyAccount;

  if (!isRegisterAsCompany) return { isRegisterAsCompany: false };

  return {
    isRegisterAsCompany: true,
    companyName: firstFilled(order?.companyName, payment?.companyName, client?.companyName),
    ICO: firstFilled(order?.ICO, payment?.ICO, client?.ico),
    DIC: firstFilled(order?.DIC, payment?.DIC, client?.dic),
    IC_DPH: firstFilled(order?.IC_DPH, payment?.IC_DPH, client?.ic_dph),
  };
};
