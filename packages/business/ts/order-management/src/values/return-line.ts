import { accessor } from '@entifix/core';
import {
  type KitStock,
  KitStockRow,
  SALE_UNIT_NAME_KEY,
  SALE_UNIT_SCALES,
  SALE_UNIT_SYMBOL_KEY,
  type SaleUnit,
  SaleUnits,
} from '@r10c/business-ts-sales-vocabulary';

/**
 * One line of a return (ADR 0089 §2): which line of the order came back, how
 * much of it, and its share of the line's money and tax — computed once, when
 * the return was recorded, and carried as it is by every step after.
 *
 * `prior` is how much of the line earlier returns held when this one was
 * priced. The claim matches only while that still holds, so the shares of
 * every return on one line telescope to the line exactly; a return priced
 * against a line another return has since moved is refused `returnStale`
 * rather than refunding a centavo the sale never took.
 *
 * A value on `ProductReturn`'s composition: described by its accessors and
 * read as a plain object off the wire, like `OrderItem`.
 */
export class ReturnLine {
  // #region properties
  #itemIndex = 0;
  #offeringId = '';
  #name = '';
  #saleUnit?: SaleUnit;
  #quantity = 0;
  #prior = 0;
  #amount = 0;
  #taxableBase = 0;
  #taxAmount = 0;
  #stockOfferingId?: string;
  #stockUnit?: SaleUnit;
  #stockQuantity?: number;
  #kitComponents?: readonly KitStock[];
  // #endregion

  /** The order line it came back from, by position. */
  @accessor({
    type: 'number',
    labelKey: 'entity:product-return.fields.line.itemIndex',
    display: 'none',
  })
  get itemIndex(): number {
    return this.#itemIndex;
  }
  set itemIndex(value: number) {
    this.#itemIndex = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:product-return.fields.line.offeringId',
    display: 'none',
  })
  get offeringId(): string {
    return this.#offeringId;
  }
  set offeringId(value: string) {
    this.#offeringId = value;
  }

  /** The description as sold, copied from the order line. */
  @accessor({
    type: 'string',
    labelKey: 'entity:product-return.fields.line.name',
  })
  get name(): string {
    return this.#name;
  }
  set name(value: string) {
    this.#name = value;
  }

  @accessor({
    type: 'enum',
    labelKey: 'entity:product-return.fields.line.saleUnit',
    enumValues: SaleUnits,
    enumLabelKey: SALE_UNIT_NAME_KEY,
    display: 'none',
  })
  get saleUnit(): SaleUnit | undefined {
    return this.#saleUnit;
  }
  set saleUnit(value: SaleUnit | undefined) {
    this.#saleUnit = value;
  }

  /** In the order line's scale, as the order line's own quantity is. */
  @accessor({
    type: 'number',
    labelKey: 'entity:product-return.fields.line.quantity',
    scaled: {
      unitMember: 'saleUnit',
      units: SALE_UNIT_SCALES,
      unitLabelKey: SALE_UNIT_SYMBOL_KEY,
    },
  })
  get quantity(): number {
    return this.#quantity;
  }
  set quantity(value: number) {
    this.#quantity = value;
  }

  /** What earlier returns held of the line when this one was priced. */
  @accessor({
    type: 'number',
    labelKey: 'entity:product-return.fields.line.prior',
    display: 'none',
  })
  get prior(): number {
    return this.#prior;
  }
  set prior(value: number) {
    this.#prior = value;
  }

  @accessor({
    type: 'number',
    labelKey: 'entity:product-return.fields.line.amount',
    money: { unit: 'minor', currencyMember: 'currency' },
  })
  get amount(): number {
    return this.#amount;
  }
  set amount(value: number) {
    this.#amount = value;
  }

  @accessor({
    type: 'number',
    labelKey: 'entity:product-return.fields.line.taxableBase',
    display: 'none',
  })
  get taxableBase(): number {
    return this.#taxableBase;
  }
  set taxableBase(value: number) {
    this.#taxableBase = value;
  }

  @accessor({
    type: 'number',
    labelKey: 'entity:product-return.fields.line.taxAmount',
    display: 'none',
  })
  get taxAmount(): number {
    return this.#taxAmount;
  }
  set taxAmount(value: number) {
    this.#taxAmount = value;
  }

  /** What a presentation's line puts back on its base (ADR 0082 §7). */
  @accessor({
    type: 'string',
    labelKey: 'entity:product-return.fields.line.stockOfferingId',
    display: 'none',
  })
  get stockOfferingId(): string | undefined {
    return this.#stockOfferingId;
  }
  set stockOfferingId(value: string | undefined) {
    this.#stockOfferingId = value;
  }

  @accessor({
    type: 'enum',
    labelKey: 'entity:product-return.fields.line.stockUnit',
    enumValues: SaleUnits,
    enumLabelKey: SALE_UNIT_NAME_KEY,
    display: 'none',
  })
  get stockUnit(): SaleUnit | undefined {
    return this.#stockUnit;
  }
  set stockUnit(value: SaleUnit | undefined) {
    this.#stockUnit = value;
  }

  @accessor({
    type: 'number',
    labelKey: 'entity:product-return.fields.line.stockQuantity',
    display: 'none',
  })
  get stockQuantity(): number | undefined {
    return this.#stockQuantity;
  }
  set stockQuantity(value: number | undefined) {
    this.#stockQuantity = value;
  }

  /** What a kit's line puts back on each component (ADR 0086). */
  @accessor({
    type: 'composition',
    childType: () => KitStockRow,
    labelKey: 'entity:product-return.fields.line.kitComponents',
    countLabelKey: 'entity:product-return.counts.line.kitComponents',
    display: 'none',
  })
  get kitComponents(): readonly KitStock[] | undefined {
    return this.#kitComponents;
  }
  set kitComponents(value: readonly KitStock[] | undefined) {
    this.#kitComponents = value;
  }
}
