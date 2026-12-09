import {
  DocsBody,
  DocsDescription,
  DocsPage as FumadocsPage,
  DocsTitle,
} from 'fumadocs-ui/page';
import { notFound } from 'next/navigation';

import { SERVICES_FOLDER, STORES_FOLDER } from '../../../content/catalog';
import { docsCopy, isSiteLocale } from '../../../content/copy';
import {
  address,
  type Box,
  COLUMN,
  HEADER,
  landscape,
  type Link,
  MARGIN,
  spaced,
} from '../../../content/landscape';
import { href } from '../../../content/markdown';

interface Props {
  readonly params: Promise<{ lang: string }>;
}

const resolve = async ({ params }: Props) => {
  const { lang } = await params;
  if (!isSiteLocale(lang)) notFound();
  return lang;
};

export async function generateMetadata(props: Props) {
  const copy = docsCopy(await resolve(props)).catalog.landscape;
  return { title: copy.title, description: copy.description };
}

/** A curve from the right edge of one box to the left edge of the next. */
const curve = ({ from, to }: Link) => {
  const start = { x: from.x + from.width, y: from.y + from.height / 2 };
  const end = { x: to.x, y: to.y + to.height / 2 };
  const bend = (end.x - start.x) / 2;
  return `M ${start.x} ${start.y} C ${start.x + bend} ${start.y}, ${end.x - bend} ${end.y}, ${end.x} ${end.y}`;
};

const STROKE: Record<Link['kind'], { dash?: string; opacity: number }> = {
  route: { opacity: 0.9 },
  writes: { opacity: 0.7 },
  'kept-in': { dash: '3 3', opacity: 0.35 },
  bus: { dash: '2 4', opacity: 0.35 },
};

const Rect = ({ box }: { box: Box }) => (
  <rect
    x={box.x}
    y={box.y}
    width={box.width}
    height={box.height}
    rx="6"
    className="fill-surface-elevated stroke-border-control"
  />
);

const Line = ({
  x,
  y,
  size = 13,
  mono = false,
  bold = false,
  children,
}: {
  x: number;
  y: number;
  size?: number;
  mono?: boolean;
  bold?: boolean;
  children: string;
}) => (
  <text
    x={x}
    y={y}
    fill="currentColor"
    fontSize={size}
    fontWeight={bold ? '600' : undefined}
    fontFamily={mono ? 'monospace' : undefined}
  >
    {children}
  </text>
);

/**
 * The fleet from the browser to the database (#847). Static SVG laid out at
 * build time from the registers, like the store map (#657); a table below
 * carries the same facts for a reader who cannot use the drawing.
 */
export default async function Landscape(props: Props) {
  const lang = await resolve(props);
  const catalog = docsCopy(lang).catalog;
  const copy = catalog.landscape;
  const map = landscape();
  const columns = Object.entries(COLUMN) as [keyof typeof COLUMN, number][];
  return (
    <FumadocsPage full>
      <div data-pagefind-body="">
        <DocsTitle>{copy.title}</DocsTitle>
        <DocsDescription>{copy.description}</DocsDescription>
        <DocsBody>
          <div className="overflow-x-auto">
            <svg
              role="img"
              aria-labelledby="landscape-title"
              viewBox={`0 0 ${map.width} ${map.height}`}
              className="h-auto w-full min-w-[960px] text-content"
            >
              <title id="landscape-title">{copy.description}</title>
              {columns.map(([name, column]) => (
                <Line
                  key={name}
                  x={map.columnX(column)}
                  y={MARGIN + HEADER / 2}
                  bold
                >
                  {copy.columns[name]}
                </Line>
              ))}
              {map.links.map(link => {
                const stroke = STROKE[link.kind];
                return (
                  <path
                    key={`${link.from.key}->${link.to.key}`}
                    d={curve(link)}
                    fill="none"
                    stroke="currentColor"
                    strokeOpacity={stroke.opacity}
                    strokeDasharray={stroke.dash}
                  />
                );
              })}
              {map.origins.map(origin => (
                <g key={origin.key}>
                  <Rect box={origin} />
                  <Line x={origin.x + 12} y={origin.y + 20} mono>
                    {address(origin.origin)}
                  </Line>
                  <Line x={origin.x + 12} y={origin.y + 36} size={11}>
                    {origin.app}
                  </Line>
                </g>
              ))}
              <g>
                <Rect box={map.edge} />
                <Line x={map.edge.x + 12} y={map.edge.y + 22} bold>
                  {copy.edge}
                </Line>
                <Line x={map.edge.x + 12} y={map.edge.y + 40} size={11}>
                  {copy.edgeNote}
                </Line>
                <Line
                  x={map.edge.x + 12}
                  y={map.edge.y + 56}
                  size={11}
                  mono
                >
                  {spaced(map.realtimePrefix, '→', copy.realtime)}
                </Line>
              </g>
              {map.apps.map(app => (
                <g key={app.key}>
                  <Rect box={app} />
                  <Line x={app.x + 12} y={app.y + 20} mono>
                    {app.app}
                  </Line>
                  <Line x={app.x + 12} y={app.y + 36} size={11}>
                    {spaced(copy.nextOn, address(app.upstream))}
                  </Line>
                </g>
              ))}
              {map.services.map(service => (
                <a
                  key={service.key}
                  href={href(lang, SERVICES_FOLDER, service.slice)}
                  className="no-underline"
                >
                  <Rect box={service} />
                  <Line x={service.x + 12} y={service.y + 20} mono>
                    {spaced(service.project, address(service.port))}
                  </Line>
                  <Line x={service.x + 12} y={service.y + 38} size={11}>
                    {service.onBus
                      ? spaced(copy.slice, service.slice, '·', copy.onBus)
                      : spaced(copy.slice, service.slice)}
                  </Line>
                </a>
              ))}
              {map.stores.map(store => (
                <a
                  key={store.key}
                  href={href(lang, STORES_FOLDER, store.name)}
                  className="no-underline"
                >
                  <Rect box={store} />
                  <Line x={store.x + 12} y={store.y + 20} mono>
                    {store.name}
                  </Line>
                  <Line x={store.x + 12} y={store.y + 36} size={11}>
                    {catalog.planes[store.plane]}
                  </Line>
                </a>
              ))}
              {map.engines.map(engine => (
                <g key={engine.key}>
                  <Rect box={engine} />
                  <Line x={engine.x + 12} y={engine.y + 20} bold>
                    {copy.engines[engine.engine]}
                  </Line>
                  <Line x={engine.x + 12} y={engine.y + 36} size={10}>
                    {copy.engineNotes[engine.engine]}
                  </Line>
                </g>
              ))}
            </svg>
          </div>
          <h2>{copy.tableTitle}</h2>
          <table>
            <thead>
              <tr>
                <th>{copy.columns.service}</th>
                <th>{copy.port}</th>
                <th>{copy.stores}</th>
              </tr>
            </thead>
            <tbody>
              {map.services.map(service => (
                <tr key={service.key}>
                  <td>
                    <a href={href(lang, SERVICES_FOLDER, service.slice)}>
                      {spaced(service.project, '·', service.slice)}
                    </a>
                    {service.onBus ? ` (${copy.onBus})` : ''}
                  </td>
                  <td>{service.port}</td>
                  <td>
                    {map.stores
                      .filter(store => store.writer === service.slice)
                      .map(
                        store =>
                          `${store.name} (${store.engines
                            .map(engine => copy.engines[engine])
                            .join(', ')})`,
                      )
                      .join(' · ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DocsBody>
      </div>
    </FumadocsPage>
  );
}
