/** Shared domain types used by UI, mock services and future API services. */
export type ISODate = string;

export type Officer = {
  id: string;
  name: string;
  collarNumber: string;
  siaLicence: string;
  role: "officer" | "supervisor" | "controller" | "admin";
  organisationId: string;
  capabilities?: string[];
  roleId?:import("@/config/roles").RoleId;
  qualifications?:string[];
  frontline?: boolean;
};

export type Site = { id:string;name:string;code:string;region:string;address:string;environment?:string;zones?:string[];jurisdiction?:string;client?:string };

export type Shift = { id: string; officerId: string; siteId: string; start: ISODate; end: ISODate; status: "scheduled" | "active" | "ended" };

export type EmergencyAlertReceipt = { alertId: string; deliveredAt: ISODate; acknowledgedBy?: Promise<string> };
