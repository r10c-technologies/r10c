import { SAMPLE_TERMS, type SampleTerm } from './catalog-reference.js';

/**
 * One characteristic a sample product states (ADR 0014). A code that names a
 * `SAMPLE_TERMS` entry resolves to it and takes its label, type and unit;
 * any other code is the vendor's own and declares them here.
 */
export interface SampleCharacteristic {
  readonly code: string;
  readonly value: string;
  readonly required?: boolean;
  /** A free-form characteristic's label and type; absent for a term-backed one. */
  readonly own?: {
    readonly label: string;
    readonly valueType: 'string' | 'number' | 'boolean';
    readonly unit?: string;
  };
}

/**
 * What each sample product holds, by product key — chosen so every vertical's
 * storefront shows a characteristics table and a facet with more than one
 * value: thread and head on screws, connector and power on chargers, leather
 * type and thickness on hides. A variant row states its own values; its
 * product declares the union of its rows' codes.
 */
export const SAMPLE_CHARACTERISTICS: Readonly<
  Record<string, readonly SampleCharacteristic[]>
> = {
  // Ferretería El Martillo.
  'tornillo-madera-8': [
    { code: 'headType', value: 'Phillips', required: true },
    { code: 'length', value: '38' },
    { code: 'material', value: 'Acero' },
  ],
  'tornillo-madera-8-caja': [
    { code: 'headType', value: 'Phillips', required: true },
    { code: 'length', value: '38' },
  ],
  'tornillo-tablayeso': [
    { code: 'headType', value: 'Phillips', required: true },
    { code: 'length', value: '25' },
    { code: 'material', value: 'Acero' },
  ],
  'clavo-2': [
    { code: 'length', value: '51' },
    { code: 'material', value: 'Acero' },
  ],
  'cable-thhn-12': [
    { code: 'material', value: 'Cobre' },
    {
      code: 'gauge',
      value: '12 AWG',
      own: { label: 'Calibre', valueType: 'string' },
    },
  ],
  'cable-thhn-14': [
    { code: 'material', value: 'Cobre' },
    {
      code: 'gauge',
      value: '14 AWG',
      own: { label: 'Calibre', valueType: 'string' },
    },
  ],
  'tubo-pvc': [{ code: 'material', value: 'PVC' }],
  // Accesorios Punto Cel.
  'cargador-usb-c-20w': [
    { code: 'connectorType', value: 'USB-C', required: true },
    { code: 'power', value: '20' },
  ],
  'cable-usb-c': [
    { code: 'connectorType', value: 'USB-C', required: true },
    { code: 'length', value: '1000' },
  ],
  'cable-lightning': [
    { code: 'connectorType', value: 'Lightning', required: true },
    { code: 'length', value: '1000' },
  ],
  'bateria-10000': [
    { code: 'connectorType', value: 'USB-C' },
    {
      code: 'capacity',
      value: '10000',
      own: { label: 'Capacidad', valueType: 'number', unit: 'mAh' },
    },
  ],
  'audifonos-inalambricos': [
    {
      code: 'wireless',
      value: 'true',
      own: { label: 'Inalámbricos', valueType: 'boolean' },
    },
  ],
  'vidrio-a15': [{ code: 'thickness', value: '0.33' }],
  'vidrio-iphone-13': [{ code: 'thickness', value: '0.33' }],
  // Peletería La Horma.
  'cuerina-negra': [
    { code: 'leatherType', value: 'Sintético', required: true },
    { code: 'thickness', value: '1.2' },
  ],
  'cuerina-cafe': [
    { code: 'leatherType', value: 'Sintético', required: true },
    { code: 'thickness', value: '1.2' },
  ],
  'charol-negro': [
    { code: 'leatherType', value: 'Charol', required: true },
    { code: 'thickness', value: '1' },
  ],
  'suela-hule-caballero': [
    { code: 'thickness', value: '8' },
    {
      code: 'compound',
      value: 'Hule',
      own: { label: 'Compuesto', valueType: 'string' },
    },
  ],
  'suela-pu-dama': [
    { code: 'thickness', value: '6' },
    {
      code: 'compound',
      value: 'Poliuretano',
      own: { label: 'Compuesto', valueType: 'string' },
    },
  ],
};

const termOf = (code: string): SampleTerm | undefined =>
  SAMPLE_TERMS.find(term => term.code === code);

/** A characteristic row as a specification declares it, in the wire shape. */
export interface SampleCharacteristicRow {
  readonly code: string;
  readonly label: string;
  readonly valueType: 'string' | 'number' | 'boolean' | 'enum';
  readonly termId?: string;
  readonly choices?: string;
  readonly unit?: string;
  readonly required?: true;
}

/**
 * The rows a product's specification declares, from the characteristics its
 * rows state, in first-stated order. A term-backed enum offers every value the
 * term holds, so a variant's other value is a choice too.
 */
export const sampleCharacteristicRows = (
  keys: readonly string[],
  table: Readonly<
    Record<string, readonly SampleCharacteristic[]>
  > = SAMPLE_CHARACTERISTICS,
): SampleCharacteristicRow[] => {
  const rows = new Map<string, SampleCharacteristicRow>();
  for (const key of keys)
    for (const stated of table[key] ?? []) {
      if (rows.has(stated.code)) continue;
      const required =
        stated.required === true ? { required: true as const } : {};
      const term = termOf(stated.code);
      if (term !== undefined) {
        rows.set(stated.code, {
          code: stated.code,
          label: term.label.es,
          valueType: term.valueType,
          termId: `term-${term.code}`,
          ...(term.values === undefined
            ? {}
            : { choices: term.values.join(', ') }),
          ...required,
        });
        continue;
      }
      const own = stated.own;
      if (own === undefined)
        throw new Error(
          `'${stated.code}' on '${key}' is no term and declares no label`,
        );
      rows.set(stated.code, {
        code: stated.code,
        label: own.label,
        valueType: own.valueType,
        ...(own.unit === undefined ? {} : { unit: own.unit }),
        ...required,
      });
    }
  return Array.from(rows.values());
};

/** What one sample product's offering holds, in the wire shape. */
export const sampleCharacteristicValues = (
  key: string,
): { code: string; value: string }[] =>
  (SAMPLE_CHARACTERISTICS[key] ?? []).map(({ code, value }) => ({
    code,
    value,
  }));
