import { themes as prismThemes } from 'prism-react-renderer';
import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import fs from 'node:fs';
import path from 'node:path';
import type { Drink } from './src/components/FilterDrinks';
import type { Tune } from './src/components/FilterTunes';
import type { Dive } from './src/components/FilterDives';

const interpolate = (template: string, values: Record<string, string>): string => {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key) => values[key] ?? match);
};

function splitDiveCsvRow(line: string): string[] {
  const values: string[] = [];
  let current = '';
  let bracketDepth = 0;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    const next = line[i + 1] ?? '';

    if (ch === '[' && next === '[') {
      bracketDepth += 1;
      current += ch;
      continue;
    }

    if (ch === ']' && next === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
      current += ch;
      continue;
    }

    if (ch === ',' && bracketDepth === 0) {
      values.push(current.trim());
      current = '';
      continue;
    }

    current += ch;
  }

  values.push(current.trim());
  return values;
}

function createDrinksStatsPlugin() {
  return {
    name: 'drinks-stats',
    async loadContent() {
      const dir = path.join(__dirname, 'docs', 'drinks');
      const files = fs
        .readdirSync(dir)
        .filter((file) => /\.md$/.test(file));

      const countsByRating = new Map<number, number>([
        [1, 0],
        [2, 0],
        [3, 0],
        [4, 0],
        [5, 0],
      ]);

      const spiritCounts = new Map<string, number>();
      const glassCounts = new Map<string, number>();
      const drinks: Drink[] = [];
      const csvRows: Array<[string, string, string, number]> = [];

      for (const file of files) {
        const filePath = path.join(dir, file);
        const content = fs.readFileSync(filePath, 'utf8');

        const ratingMatches = [...content.matchAll(/^\s*-\s*(★{1,5}☆{0,4})\s*$/gm)];
        const lastRating = ratingMatches.at(-1)![1];
        const stars = (lastRating.match(/★/g) ?? []).length;

        if (stars >= 1 && stars <= 5) {
          countsByRating.set(stars, (countsByRating.get(stars) ?? 0) + 1);
        }

        const title = content.match(/^# (.+)$/m)![1].trim();

        const ingredientSection = content.match(/## Ingredients\n([\s\S]*?)(?=##|\Z)/)![1];
        const ingredients = [...ingredientSection.matchAll(/^- .*?`([^`]+)`/gm)]
          .map(([, ingredient]) => {
            const name = ingredient.trim();
            return name.charAt(0).toUpperCase() + name.slice(1);
          });
        const spirit = ingredients[0];
        if (spirit === undefined) {
          throw new Error(`No ingredients found for ${file}`);
        }
        spiritCounts.set(spirit, (spiritCounts.get(spirit) ?? 0) + 1);

        const glasswareSection = content.match(/## Glassware\n([\s\S]*?)(?=##|\Z)/)![1];
        const glassware = glasswareSection.match(/^- (.+)$/m)![1].trim().replace(/ glass$/, '');
        glassCounts.set(glassware, (glassCounts.get(glassware) ?? 0) + 1);

        drinks.push({
          id: `drinks/${path.basename(file, '.md')}`,
          title,
          spirit,
          ingredients,
          glassware,
          rating: stars,
        });

        csvRows.push([title, spirit, glassware, stars]);
      }

      const csvPath = path.join(__dirname, 'static', 'drinks.csv');
      const escapeCsv = (value: string | number) => {
        const s = String(value);
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const csvLines = [
        'Name,Base spirit,Glassware,Rating',
        ...csvRows.map((row) => row.map((value) => escapeCsv(value)).join(',')),
      ];
      fs.writeFileSync(csvPath, csvLines.join('\n'), 'utf8');

      const fileCount = files.length;
      const weightedSum = [...countsByRating.entries()].reduce(
        (sum, [rating, count]) => sum + rating * count,
        0,
      );
      const averageRating = (fileCount > 0 ? Math.round((weightedSum / fileCount) * 10) / 10 : 0).toFixed(1);

      const topSpirit = [...spiritCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .at(0)?.[0] ?? '-';

      const topGlassware = [...glassCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .at(0)?.[0] ?? '-';

      return {
        fileCount,
        averageRating,
        topSpirit,
        topGlassware,
        drinks: drinks.sort((a, b) => a.title.localeCompare(b.title)),
        ratings: ['★☆☆☆☆', '★★☆☆☆', '★★★☆☆', '★★★★☆', '★★★★★'].map((stars, index) => {
          const count = countsByRating.get(index + 1) ?? 0;
          return {
            stars,
            count,
            percentage: fileCount > 0 ? Math.round((count / fileCount) * 100) : 0,
          };
        }),
      };
    },
    async contentLoaded({
      content,
      actions,
    }: {
      content: unknown;
      actions: { setGlobalData: (data: unknown) => void };
    }) {
      actions.setGlobalData(content);
    },
  };
}

function createTunesGeneratorPlugin() {
  return {
    name: 'tunes-generator',
    async loadContent() {
      const sourcePath = path.join(__dirname, 'static', 'tunes');
      const docsPath = path.join(__dirname, 'docs', 'tunes');

      const templatePath = path.join(docsPath, '_template.md');
      const categoryPath = path.join(docsPath, '_category.mdx');

      const template = fs.readFileSync(templatePath, 'utf8');
      const categoryTemplate = fs.readFileSync(categoryPath, 'utf8');

      const docsChildren = fs.readdirSync(docsPath, { withFileTypes: true });
      for (const entry of docsChildren) {
        if (entry.isDirectory()) {
          fs.rmSync(path.join(docsPath, entry.name), { recursive: true });
        }
      }

      const categories = fs
        .readdirSync(sourcePath, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();

      for (const category of categories) {
        const sourceCategoryDir = path.join(sourcePath, category);
        const docsCategoryDir = path.join(docsPath, category);
        fs.mkdirSync(docsCategoryDir, { recursive: true });

        const categoryName = category.charAt(0).toUpperCase() + category.slice(1);

        const categoryPage = interpolate(categoryTemplate, {
          CATEGORY_NAME: categoryName,
          CATEGORY_SLUG: category,
        });
        fs.writeFileSync(path.join(docsCategoryDir, 'index.mdx'), categoryPage, 'utf8');

        const files = fs
          .readdirSync(sourceCategoryDir)
          .filter((file) => /\.abc$/.test(file))
          .sort((a, b) => a.localeCompare(b));

        for (const file of files) {
          const fileName = file.replace(/\.abc$/, '');
          const abcContent = fs.readFileSync(path.join(sourceCategoryDir, file), 'utf8');
          const encodedCategory = encodeURIComponent(category);
          const encodedFile = encodeURIComponent(file);

          const markdown = interpolate(template, {
            ABC_JSON: JSON.stringify(abcContent),
            DOWNLOAD_URL: `/tunes/${encodedCategory}/${encodedFile}`,
          });

          fs.writeFileSync(path.join(docsCategoryDir, `${fileName}.md`), markdown, 'utf8');
        }
      }
    },
  };
}

function getTuneMode(keySignature: string): string {
  const match = keySignature.trim().match(/^[A-G][#b]?(m|dor|mix)?$/);
  if (!match) {
    throw new Error(`Unsupported ABC key signature: ${keySignature}`);
  }

  switch (match[1]) {
    case 'm': return 'Minor';
    case 'dor': return 'Dorian';
    case 'mix': return 'Mixolydian';
    default: return 'Major';
  }
}

function createTunesStatsPlugin() {
  return {
    name: 'tunes-stats',
    async loadContent() {
      const sourcePath = path.join(__dirname, 'static', 'tunes');
      const categories = fs
        .readdirSync(sourcePath, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();

      const tuneTypeCounts = new Map<string, number>();
      const keySignatureCounts = new Map<string, number>();
      const modeCounts = new Map<string, number>();
      const tunesByCategory = new Map<string, Array<{ title: string; url: string; keySignature: string }>>();
      const tunes: Tune[] = [];
      const csvRows: Array<[string, string, string]> = [];
      let fileCount = 0;

      for (const category of categories) {
        const sourceCategoryDir = path.join(sourcePath, category);
        const files = fs
          .readdirSync(sourceCategoryDir)
          .filter((file) => /\.abc$/.test(file))
          .sort((a, b) => a.localeCompare(b));

        fileCount += files.length;

        for (const file of files) {
          const filePath = path.join(sourceCategoryDir, file);
          const content = fs.readFileSync(filePath, 'utf8');
          const title = content.match(/^T:(.+)$/m)![1].trim();
          const tuneTypeRaw = content.match(/^R:(.+)$/m)![1];
          const tuneType = tuneTypeRaw.charAt(0).toUpperCase() + tuneTypeRaw.slice(1);
          const keySignature = content.match(/^K:(.+)$/m)![1];
          const mode = getTuneMode(keySignature);

          tunes.push({
            id: `tunes/${category}/${path.basename(file, '.abc')}`,
            title,
            tuneType,
            keySignature,
            mode,
            tonic: keySignature.trim().replace(/(?:dor|mix|m)$/, ''),
          });

          tuneTypeCounts.set(tuneType, (tuneTypeCounts.get(tuneType) ?? 0) + 1);
          keySignatureCounts.set(keySignature, (keySignatureCounts.get(keySignature) ?? 0) + 1);
          modeCounts.set(mode, (modeCounts.get(mode) ?? 0) + 1);

          const url = `/tunes/${encodeURIComponent(category)}/${encodeURIComponent(file.replace(/\.abc$/, ''))}`;
          const categoryTunes = tunesByCategory.get(category) ?? [];
          categoryTunes.push({ title, url, keySignature });
          tunesByCategory.set(category, categoryTunes);

          csvRows.push([title, tuneType, keySignature]);
        }
      }

      const escapeCsv = (value: string) => /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
      const csvLines = [
        'Name,Tune type,Key signature',
        ...csvRows.map((row) => row.map(escapeCsv).join(',')),
      ];
      fs.writeFileSync(path.join(__dirname, 'static', 'tunes.csv'), csvLines.join('\n'), 'utf8');

      const topTuneType = [...tuneTypeCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .at(0)?.[0] ?? '-';

      const topKeySignature = [...keySignatureCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .at(0)?.[0] ?? '-';

      const topMode = [...modeCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .at(0)?.[0] ?? '-';

      return {
        fileCount,
        categoryCount: categories.length,
        topMode,
        topTuneType,
        topKeySignature,
        tunes: tunes.sort((a, b) => a.title.localeCompare(b.title)),
        tunesByCategory: Object.fromEntries(
          [...tunesByCategory.entries()].map(([category, tunes]) => [
            category,
            [...tunes].sort((a, b) => a.title.localeCompare(b.title)),
          ]),
        ),
      };
    },
    async contentLoaded({
      content,
      actions,
    }: {
      content: unknown;
      actions: { setGlobalData: (data: unknown) => void };
    }) {
      actions.setGlobalData(content);
    },
  };
}

function createDivesGeneratorPlugin() {
  return {
    name: 'dives-generator',
    async loadContent() {
      const csvPath = path.join(__dirname, 'static', 'dives.csv');
      const content = fs.readFileSync(csvPath, 'utf8');
      const lines = content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);

      const dir = path.join(__dirname, 'docs', 'dives');
      const files = fs.readdirSync(dir);

      for (const file of files) {
        if (/^\d+\.md$/.test(file)) {
          fs.unlinkSync(path.join(dir, file));
        }
      }

      const header = splitDiveCsvRow(lines[0]);
      const rows = lines.slice(1);

      const stripNumber = (value: string): string => {
        const match = value.match(/-?\d+(?:\.\d+)?/);
        return match?.[0] ?? '';
      };

      const formatDate = (value: string): string => {
        const match = value.trim().match(/^(\d{2})\.(\d{2})\.(\d{2})$/);
        return `20${match![3]}-${match![2]}-${match![1]}`;
      };

      const templatePath = path.join(dir, '_template.md');
      const template = fs.readFileSync(templatePath, 'utf8');

      rows.forEach((row, idx) => {
        const diveNumber = rows.length - idx;

        const cols = splitDiveCsvRow(row);
        const getColumn = (col: string) => cols[header.indexOf(col)] || '';

        const date = formatDate(getColumn('Date'));
        const diveSite = getColumn('Spot title');
        const lat = getColumn('Spot latitude');
        const lon = getColumn('Spot longitude');
        const depth = stripNumber(getColumn('Deep'));
        const diveTime = getColumn('Dive length');
        const minTemperature = stripNumber(getColumn('Depth temperature'));
        const maxTemperature = stripNumber(getColumn('Surface temperature'));
        const suit = getColumn('Suit');
        const weight = stripNumber(getColumn('Ballast'));
        const visibility = stripNumber(getColumn('Visibility'));

        const tankRaw = getColumn('Ballons[[Material,Volume,Gas,Pressure(start-finish)]]');
        let tankMaterial = '-';
        let tankVolume = '-';
        let gas = '-';

        if (tankRaw.startsWith('[[')) {
          const tankMatch = tankRaw.match(/\[\[(.*?)\]\]/)!;
          const [materialRaw = '', volumeRaw = '', gasRaw = ''] = tankMatch[1]
            .split(',')
            .map((part) => part.trim());
          tankMaterial = materialRaw || '-';
          tankVolume = stripNumber(volumeRaw) || '-';

          if (gasRaw) {
            const nitroxMatch = gasRaw.match(/^Nitrox\s*\((\d+)%?\)$/);

            if (nitroxMatch) {
              gas = `Nitrox (${nitroxMatch[1]}%)`;
            } else {
              gas = gasRaw.charAt(0).toUpperCase() + gasRaw.slice(1).toLowerCase();
            }
          }
        }

        const markdown = interpolate(template, {
          SIDEBAR_POSITION: String(idx + 1),
          DIVE_NUMBER: String(diveNumber),
          LATITUDE: lat,
          LONGITUDE: lon,
          DATE: date,
          DIVE_SITE: diveSite,
          DEPTH: depth,
          DIVE_TIME: diveTime,
          TANK_MATERIAL: tankMaterial,
          TANK_VOLUME: tankVolume,
          GAS: gas,
          LOWEST_TEMPERATURE: minTemperature,
          HIGHEST_TEMPERATURE: maxTemperature,
          SUIT: suit,
          WEIGHT: weight,
          VISIBILITY: visibility,
        });

        const filePath = path.join(dir, `${diveNumber}.md`);
        fs.writeFileSync(filePath, markdown, 'utf8');
      });
    },
  };
}

function createDivesStatsPlugin() {
  return {
    name: 'dives-stats',
    async loadContent() {
      const filePath = path.join(__dirname, 'static', 'dives.csv');
      const content = fs.readFileSync(filePath, 'utf8');
      const lines = content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);

      const header = splitDiveCsvRow(lines[0]);
      const rows = lines.slice(1).map(splitDiveCsvRow);
      const dives: Dive[] = [];

      let totalMinutes = 0;
      let maxDepth = 0;
      let maxTime = 0;
      let minDepthTemperature = Number.POSITIVE_INFINITY;
      let maxSurfaceTemperature = Number.NEGATIVE_INFINITY;

      const diveSiteCounts = new Map<string, number>();
      const diveSiteCoordinates = new Map<string, { lat: string; lon: string }>();
      const stripNumber = (value: string): string => {
        const match = value.match(/-?\d+(?:\.\d+)?/);
        return match?.[0] ?? '';
      };

      for (const [index, row] of rows.entries()) {
        const getColumn = (name: string) => row[header.indexOf(name)]?.trim() ?? '';
        const rawDate = getColumn('Date');
        const dateMatch = rawDate.match(/^(\d{2})\.(\d{2})\.(\d{2})$/);
        if (!dateMatch) {
          throw new Error(`Unsupported dive date: ${rawDate}`);
        }
        const date = `20${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;
        const tankRaw = getColumn('Ballons[[Material,Volume,Gas,Pressure(start-finish)]]');
        const tankMatch = tankRaw.match(/^\[\[(.*?)\]\]$/);
        const gasRaw = tankMatch?.[1].split(',')[2]?.trim() ?? '';
        const nitroxMatch = gasRaw.match(/^Nitrox\s*\((\d+)%?\)$/);
        const gas = nitroxMatch
          ? `Nitrox (${nitroxMatch[1]}%)`
          : gasRaw
            ? gasRaw.charAt(0).toUpperCase() + gasRaw.slice(1).toLowerCase()
            : '-';
        const diveNumber = rows.length - index;

        dives.push({
          id: `dives/${diveNumber}`,
          number: diveNumber,
          date,
          site: getColumn('Spot title'),
          depth: stripNumber(getColumn('Deep')),
          duration: stripNumber(getColumn('Dive length')),
          gas,
        });

        const depthRaw = row[header.indexOf('Deep')].trim();
        const depth = Number.parseFloat(depthRaw);
        if (Number.isFinite(depth)) {
          maxDepth = Math.max(maxDepth, depth);
        }

        const diveLengthRaw = row[header.indexOf('Dive length')].trim();
        const diveLength = Number.parseInt(diveLengthRaw.replace(/[^\d-]/g, ''), 10);
        if (Number.isFinite(diveLength)) {
          totalMinutes += diveLength;
          maxTime = Math.max(maxTime, diveLength);
        }

        const depthTemperatureRaw = row[header.indexOf('Depth temperature')].trim();
        const depthTemperature = Number.parseFloat(depthTemperatureRaw);
        if (Number.isFinite(depthTemperature)) {
          minDepthTemperature = Math.min(minDepthTemperature, depthTemperature);
        }

        const surfaceTemperatureRaw = row[header.indexOf('Surface temperature')].trim();
        const surfaceTemperature = Number.parseFloat(surfaceTemperatureRaw);
        if (Number.isFinite(surfaceTemperature)) {
          maxSurfaceTemperature = Math.max(maxSurfaceTemperature, surfaceTemperature);
        }

        const diveSite = row[header.indexOf('Spot title')].trim();
        diveSiteCounts.set(diveSite, (diveSiteCounts.get(diveSite) ?? 0) + 1);

        const lat = row[header.indexOf('Spot latitude')]?.trim() ?? '0';
        const lon = row[header.indexOf('Spot longitude')]?.trim() ?? '0';
        diveSiteCoordinates.set(diveSite, { lat, lon });
      }

      const hours = Math.floor(totalMinutes / 60);
      const minutes = totalMinutes % 60;
      const averageTime = rows.length > 0 ? Math.round(totalMinutes / rows.length) : 0;
      const topDiveSites = diveSiteCounts.size === 0
        ? Array.from({ length: 5 }, () => ({
          name: '-',
          count: 0,
          lat: '0',
          lon: '0',
        }))
        : [...diveSiteCounts.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([name, count]) => ({
            name,
            count,
            lat: diveSiteCoordinates.get(name)?.lat,
            lon: diveSiteCoordinates.get(name)?.lon,
          }));

      return {
        rowCount: rows.length,
        diveSites: diveSiteCounts.size,
        totalTime: `${hours}:${String(minutes).padStart(2, '0')}`,
        averageTime: `${averageTime} min`,
        maxTime: `${maxTime} min`,
        maxDepth: `${maxDepth} m`,
        minTemperature: Number.isFinite(minDepthTemperature) ? `${minDepthTemperature} °C` : '-',
        maxTemperature: Number.isFinite(maxSurfaceTemperature) ? `${maxSurfaceTemperature} °C` : '-',
        topDiveSites,
        dives: dives.sort((a, b) => b.date.localeCompare(a.date) || b.number - a.number),
      };
    },
    async contentLoaded({
      content,
      actions,
    }: {
      content: unknown;
      actions: { setGlobalData: (data: unknown) => void };
    }) {
      actions.setGlobalData(content);
    },
  };
}

const config: Config = {
  title: 'Mattias Holm',
  tagline: 'A website dedicated to my hobbies',
  favicon: '/img/favicon.ico',

  url: 'https://mattiasholm.github.io',
  baseUrl: '/',
  trailingSlash: false,

  onBrokenLinks: 'throw',

  markdown: {
    hooks: {
      onBrokenMarkdownLinks: 'warn',
      onBrokenMarkdownImages: 'warn',
    }
  },

  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  presets: [
    [
      'classic',
      {
        docs: {
          routeBasePath: '/',
          sidebarPath: './sidebars.ts',
          async sidebarItemsGenerator({ defaultSidebarItemsGenerator, ...args }) {
            const sidebarItems = await defaultSidebarItemsGenerator(args);
            return sidebarItems.filter((item) => {
              return !('id' in item && item.id.endsWith('/index'));
            });
          },
        },
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  plugins: [
    createDrinksStatsPlugin,
    createTunesGeneratorPlugin,
    createTunesStatsPlugin,
    createDivesGeneratorPlugin,
    createDivesStatsPlugin,
  ],

  themeConfig: {
    algolia: {
      appId: 'QUS0BYF6TL',
      apiKey: '099d6f2e33be7e38a662e10a39e439c0',
      indexName: 'mattiasholmio',
    },
    docs: {
      sidebar: {
        autoCollapseCategories: true,
      },
    },
    colorMode: {
      defaultMode: 'dark',
    },
    navbar: {
      logo: {
        src: '/img/favicon.ico',
      },
      items: [
        {
          label: 'Drinks',
          to: '/drinks',
        },
        {
          label: 'Tunes',
          to: '/tunes',
        },
        {
          label: 'Dives',
          to: '/dives',
        },
        {
          href: 'https://github.com/mattiasholm/mattiasholm.github.io',
          position: 'right',
          className: 'github',
        },
      ],
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
