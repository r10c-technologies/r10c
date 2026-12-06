import { ModulesPage } from '@r10c/shells-next-auth/server';
import { FULFILMENT_SERVICE_URL } from '@r10c/shells-next-fulfilment/server';
import { MARKETPLACE_ADMIN_SERVICE_URL } from '@r10c/shells-next-marketplace-admin/server';
import { ORDER_SERVICE_URL } from '@r10c/shells-next-order/server';
import { SALES_SERVICE_URL } from '@r10c/shells-next-sales/server';
import { SETTLEMENT_SERVICE_URL } from '@r10c/shells-next-settlement/server';
import { STOCK_SERVICE_URL } from '@r10c/shells-next-stock/server';

/**
 * Módulos (ADR 0096). Each module's service origin belongs to its own domain
 * shell, so the host composes them: one shell never imports another
 * (ADR 0077). Keyed by deployment, as `MODULES` names them.
 */
const ORIGINS: Readonly<Record<string, string>> = {
  'marketplace-admin-service': MARKETPLACE_ADMIN_SERVICE_URL,
  'stock-service': STOCK_SERVICE_URL,
  'order-service': ORDER_SERVICE_URL,
  'sales-service': SALES_SERVICE_URL,
  'fulfilment-service': FULFILMENT_SERVICE_URL,
  'settlement-service': SETTLEMENT_SERVICE_URL,
};

export default function ModulesRoute() {
  return <ModulesPage origins={ORIGINS} />;
}
