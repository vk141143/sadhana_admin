import { requireAdmin } from '../_shared/requireAdmin.ts';
import { createSadhanaManagementHandler } from '../_shared/sadhanaManagement.ts';
Deno.serve(createSadhanaManagementHandler(request => requireAdmin(request)));
