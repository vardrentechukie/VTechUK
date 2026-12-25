import { toCsv } from "@/domain/csv-out";
import { staffTemplate } from "@/domain/staff-import";
import { requirePrincipal } from "@/server/principal";
import { csvResponse, route } from "@/server/web";
export const GET = route(async () => { await requirePrincipal(); return csvResponse("vardren-staff-list.csv", toCsv(staffTemplate[0], staffTemplate.slice(1))); });
