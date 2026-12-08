'use client';

import type { ScreenType } from '@entifix/authz';
import type { Entity } from '@entifix/core';
import type { EntityCrud } from '@entifix/next-shell';
import {
  entityTabKind,
  type EntityTabScreens,
  TabRegistry,
  useTabEntityNav,
  wizardTabKind,
} from '@entifix/next-shell';
import {
  crossingCrud,
  membershipCrud,
  roleCrud,
  UserDetailPage,
  UsersPage,
} from '@r10c/shells-next-auth';
import { FULFILMENT_CRUDS } from '@r10c/shells-next-fulfilment';
import {
  CATALOG_IMPORT_LIST_SURFACE,
  CATALOG_IMPORT_SURFACE,
  CatalogImportWizard,
  MARKETPLACE_ADMIN_CRUDS,
  offeringHoldCrud,
  PRODUCT_SETUP_SURFACE,
  PRODUCT_SURFACE,
  ProductSetupWizard,
} from '@r10c/shells-next-marketplace-admin';
import {
  ORDER_CRUDS,
  PRODUCT_ORDER_SURFACE,
  readOrderOfGroup,
} from '@r10c/shells-next-order';
import {
  COUNTER_SALE_SURFACE,
  CounterSaleWizard,
  CUSTOMER_IMPORT_LIST_SURFACE,
  CUSTOMER_IMPORT_SURFACE,
  CUSTOMER_PRICE_IMPORT_SURFACE,
  CustomerImportWizard,
  CustomerPriceImportWizard,
  SALES_CRUDS,
} from '@r10c/shells-next-sales';
import {
  SETTLEMENT_MASTER_CRUDS,
  SETTLEMENT_OPERATION_CRUDS,
  settlementListView,
} from '@r10c/shells-next-settlement';
import { STOCK_CRUDS } from '@r10c/shells-next-stock';
import { ConfigurationListClientPage } from '@r10c/shells-next-system-management';

import { organizationCrud } from '../../../lib/organization-crud';
import {
  productWorkspaceCrud,
  ProductWorkspaceListPage,
} from '../../../lib/product-workspace';
import { EntityEditorTab } from './entity-tab';

/**
 * The catalog's screens, with the offering's replaced by the product
 * workspace the host composes (#564): `master:product-offering:<id>` opens the
 * same page its route does, stock regions and all.
 */
const CATALOG_CRUDS = MARKETPLACE_ADMIN_CRUDS.map(crud =>
  crud.entityKey === productWorkspaceCrud.entityKey
    ? { ...productWorkspaceCrud, ListPage: ProductWorkspaceListPage }
    : crud,
);

/**
 * The product-setup wizard as a tab: it creates a specification, so it opens
 * that specification's own tab when it is done — where the next step, offering
 * it, starts with it already chosen (#564).
 */
function CatalogImportTab({ step }: { readonly step: string | undefined }) {
  const nav = useTabEntityNav('master');
  return (
    <CatalogImportWizard
      {...(step === undefined ? {} : { step })}
      onFinished={({ id }) =>
        nav.toEntity(CATALOG_IMPORT_LIST_SURFACE.entityKey, id)
      }
    />
  );
}

/** The customer import as a tab, landing on the import's own record. */
function CustomerImportTab({ step }: { readonly step: string | undefined }) {
  const nav = useTabEntityNav('master');
  return (
    <CustomerImportWizard
      {...(step === undefined ? {} : { step })}
      onFinished={({ id }) =>
        nav.toEntity(CUSTOMER_IMPORT_LIST_SURFACE.entityKey, id)
      }
    />
  );
}

function CustomerPriceImportTab({
  step,
}: {
  readonly step: string | undefined;
}) {
  const nav = useTabEntityNav('master');
  return (
    <CustomerPriceImportWizard
      {...(step === undefined ? {} : { step })}
      onFinished={({ id }) =>
        nav.toEntity(CUSTOMER_IMPORT_LIST_SURFACE.entityKey, id)
      }
    />
  );
}

function ProductSetupTab({ step }: { readonly step: string | undefined }) {
  const nav = useTabEntityNav('master');
  return (
    <ProductSetupWizard
      {...(step === undefined ? {} : { step })}
      onFinished={({ id }) => nav.toEntity(PRODUCT_SURFACE.entityKey, id)}
    />
  );
}

/**
 * The generated screens of one shell, as the two halves a tab kind needs.
 *
 * This was two hand-written const maps and a third in `entity-tab.tsx`, all
 * keyed by the same entity keys — against the 28 entities ADR 0022 fixes for
 * v1. Nothing failed when one was missed: a key absent from the list map opened
 * a tab onto nothing, and one absent from the editor map made the sidebar's
 * open-in-workspace control silently do nothing at all (#133). The list, the
 * editor, the tab caption and the route all come from the `EntityCrud`
 * descriptor the pages themselves were generated from.
 *
 * `type` rides through to the editor, because a record tab's autosaved draft is
 * keyed on the same address the tab is — and an editor that hard-coded `master`
 * would detach an Operaciones record from its own draft while every test
 * passed.
 */
const screensFor = (
  type: ScreenType,
  partyRole: string | undefined,
  // Only the members a tab reads. A whole `EntityCrud<Entity>` would not do:
  // since entifix 0.21.0 a crud's `RelatedList` is typed by its own entity,
  // which makes `EntityCrud<T>` invariant, so no concrete crud is one.
  cruds: ReadonlyArray<
    Pick<
      EntityCrud<Entity>,
      | 'entityKey'
      | 'entityLabelKey'
      | 'entityPluralKey'
      | 'ListPage'
      | 'SingleViewPage'
    >
  >,
): EntityTabScreens => ({
  lists: Object.fromEntries(
    cruds.map(crud => [
      crud.entityKey,
      {
        // What the page inside titles itself for this reader: the entity's
        // own `@entity({ pluralKey })`, unless the shell words the list for
        // who is reading it (#559). The same table the page's `useListView`
        // reads, so a tab caption cannot drift from the heading under it.
        titleKey:
          settlementListView(crud.entityKey, partyRole).titleKey ??
          crud.entityPluralKey,
        render: () => <crud.ListPage />,
      },
    ]),
  ),
  records: Object.fromEntries(
    cruds.map(crud => [
      crud.entityKey,
      {
        labelKey: crud.entityLabelKey,
        render: (id: string) => (
          <EntityEditorTab
            type={type}
            entityKey={crud.entityKey}
            id={id}
            Page={crud.SingleViewPage}
          />
        ),
      },
    ]),
  ),
});

/**
 * Definiciones — the catalog, plus the two screens that are not `makeEntityCrud`
 * output.
 *
 * `Configuration` earns its exception: its screen is hand-built and it has no
 * record tab at all, because there is no single-configuration page to open. An
 * entity that *can* be derived is not a line here.
 */
const masterScreens = (partyRole: string | undefined): EntityTabScreens => {
  // Definiciones, and the sales channels join it: a vendor names their counter
  // and every order placed through it then references that record, which is
  // exactly the test ADR 0033 applies.
  //
  // ⚠️ **The settlement shell contributes to *both* tiers**, which is why it
  // arrives as two exports rather than one. An agreement is authored and
  // everything else that domain holds is produced, so splitting it anywhere but
  // at the shell would put a run under a heading that says a person wrote it.
  const derived = screensFor('master', partyRole, [
    ...CATALOG_CRUDS,
    ...SALES_CRUDS,
    ...SETTLEMENT_MASTER_CRUDS,
    // Every shop, the operator's (ADR 0097): an order, a ledger line and a
    // session all name the organization they were written for.
    organizationCrud,
    // A shop's own roles and its staff (ADR 0098): a membership names the
    // roles it holds, and every session acts through one.
    roleCrud,
    membershipCrud,
  ]);
  return {
    lists: {
      ...derived.lists,
      configuration: {
        titleKey: 'r10c:systemManagement.nav.configuration',
        render: () => <ConfigurationListClientPage />,
      },
      'user-identity': {
        titleKey: 'entity:user-identity.plural',
        render: () => <UsersPage />,
      },
    },
    records: {
      ...derived.records,
      // Hand-written rather than generated — auth-service's PATCH accepts two
      // aspects and nothing else — but it takes the same props every generated
      // single view does, which is what lets it be a record tab at all.
      'user-identity': {
        labelKey: 'entity:user-identity.label',
        render: (id: string) => (
          <EntityEditorTab
            type="master"
            entityKey="user-identity"
            id={id}
            Page={UserDetailPage}
          />
        ),
      },
    },
  };
};

/**
 * Every guided screen a `wizard:` tab can open.
 *
 * The third address segment is the **step**, which is the one thing ADR 0045
 * changed about the grammar — under an entity kind it is a record. The flow
 * itself decides whether to honour it: `goTo` moves only to a step already on
 * the path, so an address naming a step nobody walked opens the wizard at its
 * beginning rather than skipping the validation in between.
 */
const wizardKind = wizardTabKind({
  [PRODUCT_SETUP_SURFACE.key]: {
    titleKey: PRODUCT_SETUP_SURFACE.navLabelKey,
    render: step => <ProductSetupTab step={step} />,
  },
  // A catalog from a sheet (ADR 0084), landing on the import's own record.
  [CATALOG_IMPORT_SURFACE.key]: {
    titleKey: CATALOG_IMPORT_SURFACE.navLabelKey,
    render: step => <CatalogImportTab step={step} />,
  },
  // A vendor's customers from a sheet (ADR 0088 §8), landing on the import's
  // own record.
  [CUSTOMER_IMPORT_SURFACE.key]: {
    titleKey: CUSTOMER_IMPORT_SURFACE.navLabelKey,
    render: step => <CustomerImportTab step={step} />,
  },
  // Customers' own prices from a sheet (ADR 0088 §10), landing on the same
  // import record.
  [CUSTOMER_PRICE_IMPORT_SURFACE.key]: {
    titleKey: CUSTOMER_PRICE_IMPORT_SURFACE.navLabelKey,
    render: step => <CustomerPriceImportTab step={step} />,
  },
  // The till, addressed `wizard:counter-sale[:<step>]`. It is an Asistente for
  // the taxonomy's own reason — guided, multi-step, and it ends — and it owns no
  // entity at all, which is why it is here rather than in a `screensFor` list.
  [COUNTER_SALE_SURFACE.key]: {
    titleKey: COUNTER_SALE_SURFACE.navLabelKey,
    render: step => (
      <CounterSaleWizard
        step={step}
        readSoldOrder={readOrderOfGroup}
        orderHref={id => `${PRODUCT_ORDER_SURFACE.basePath}/${id}`}
      />
    ),
  },
});

/**
 * The workspace's tab registry.
 *
 * Which screens a host offers as tabs stays the host's decision — a second host
 * mounting the same shells may want a different set — but *how* one is
 * addressed and what renders it no longer is: `master:` and `operation:` are
 * the same parser over different descriptor lists, because the list and the
 * record are the same screen with and without an id whatever produced the
 * record (ADR 0042).
 *
 * Built per reader rather than once: a tab is captioned outside React, and a
 * vendor's settlement tab says "Mis pagos" where an operator's says "Pagos a
 * vendedores" (#559). The party role is copy only — it grants nothing
 * (ADR 0015).
 */
export const workspaceRegistryFor = (partyRole: string | undefined) =>
  new TabRegistry()
    .register(entityTabKind('master', masterScreens(partyRole)))
    // Operaciones: stock, orders, shipments and the settlement ledger, whose
    // records a *process* made — a movement upserts the item, the checkout flow
    // writes the hold, the receipt and the shipment (ADR 0033). One registration over both lists, because a tab kind is the
    // *tier* rather than the shell that contributed to it: two `entityTabKind`
    // calls for one `operation:` grammar would be two registrations racing for
    // the same prefix.
    .register(
      entityTabKind(
        'operation',
        screensFor('operation', partyRole, [
          ...STOCK_CRUDS,
          ...ORDER_CRUDS,
          ...FULFILMENT_CRUDS,
          ...SETTLEMENT_OPERATION_CRUDS,
          // Every operator crossing into a shop (ADR 0012), produced by
          // its verbs and authored by nobody.
          crossingCrud,
          // The operator's holds on published offerings (ADR 0099).
          offeringHoldCrud,
        ]),
      ),
    )
    .register(wizardKind);
