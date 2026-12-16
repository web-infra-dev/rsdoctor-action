import { summary } from '@actions/core';
import * as fs from 'fs';
import * as path from 'path';
import { gzipSync } from 'zlib';

export interface SizeData {
  totalSize: number;
  totalGzipSize?: number;
  files: Array<{
    path: string;
    size: number;
    gzipSize?: number;
    brotliSize?: number;
  }>;
}

export interface RsdoctorData {
  data: {
    chunkGraph: {
      assets: Array<{
        id: number;
        path: string;
        size: number;
        gzipSize?: number;
        chunks: string[];
      }>;
      chunks: Array<{
        id: string;
        name: string;
        initial: boolean;
        size: number;
        assets: string[];
      }>;
    };
  };
}

export interface BundleAnalysis {
  totalSize: number;
  jsSize: number;
  cssSize: number;
  htmlSize: number;
  otherSize: number;
  totalGzipSize?: number;
  jsGzipSize?: number;
  cssGzipSize?: number;
  htmlGzipSize?: number;
  otherGzipSize?: number;
  assets: Array<{
    path: string;
    size: number;
    gzipSize?: number;
    type: 'js' | 'css' | 'html' | 'other';
  }>;
  chunks: Array<{
    name: string;
    size: number;
    isInitial: boolean;
  }>;
}

function toGitHubRedirectUrl(url: string): string {
  // Keep link clickable but avoid GitHub auto-associating PR references in comments.
  // Example: https://github.com/org/repo/pull/123 -> https://redirect.github.com/org/repo/pull/123
  if (!url) return url;
  if (url.startsWith('https://redirect.github.com/')) return url;
  try {
    const u = new URL(url);
    return `https://redirect.github.com${u.pathname}${u.search}${u.hash}`;
  } catch {
    return url;
  }
}

export function formatBytes(bytes: number): string {
  // Same units and precision as the Rsdoctor UI (formatSize in
  // @rsdoctor/client), so a report and its comment show the same figures.
  const sign = bytes < 0 ? '-' : '';
  const absBytes = Math.abs(bytes);

  if (absBytes >= 1e9) return `${sign}${(absBytes / 1e9).toFixed(2)} GB`;
  if (absBytes >= 1e6) return `${sign}${(absBytes / 1e6).toFixed(2)} MB`;
  if (absBytes >= 1e3) return `${sign}${(absBytes / 1e3).toFixed(2)} KB`;
  return `${sign}${absBytes} B`;
}

function formatOptionalBytes(bytes?: number): string {
  return typeof bytes === 'number' && !isNaN(bytes) ? formatBytes(bytes) : '-';
}

function calculateOptionalDiff(current?: number, baseline?: number): string {
  if (typeof current !== 'number' || typeof baseline !== 'number') return '-';
  return calculateDiff(current, baseline).value;
}

function resolveAssetPath(
  assetPath: string,
  dataFilePath: string,
): string | null {
  const relativeDataPath = path.relative(process.cwd(), dataFilePath);
  const isDownloadedArtifact =
    relativeDataPath.split(path.sep)[0] === 'temp-artifact';
  const candidates = [
    path.isAbsolute(assetPath) && !isDownloadedArtifact ? assetPath : null,
    isDownloadedArtifact ? null : path.resolve(process.cwd(), assetPath),
    path.resolve(path.dirname(dataFilePath), assetPath),
    path.resolve(path.dirname(dataFilePath), '..', assetPath),
  ].filter(Boolean) as string[];

  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

function getAssetGzipSize(
  asset: { path: string; gzipSize?: number },
  dataFilePath: string,
): number | undefined {
  if (typeof asset.gzipSize === 'number' && !isNaN(asset.gzipSize)) {
    return asset.gzipSize;
  }

  const assetPath = resolveAssetPath(asset.path, dataFilePath);
  if (!assetPath) return undefined;

  return gzipSync(fs.readFileSync(assetPath)).length;
}

export function enrichRsdoctorDataWithGzip(filePath: string): boolean {
  try {
    if (!fs.existsSync(filePath)) return false;

    const data: RsdoctorData = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const assets = data.data?.chunkGraph?.assets;
    if (!Array.isArray(assets)) return false;

    let updated = false;
    for (const asset of assets) {
      if (typeof asset.gzipSize === 'number' && !isNaN(asset.gzipSize))
        continue;

      const gzipSize = getAssetGzipSize(asset, filePath);
      if (typeof gzipSize === 'number') {
        asset.gzipSize = gzipSize;
        updated = true;
      }
    }

    if (updated) {
      fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`);
    }

    return updated;
  } catch (error) {
    console.warn(
      `Failed to enrich rsdoctor data with gzip sizes from ${filePath}:`,
      error,
    );
    return false;
  }
}

export function parseRsdoctorData(filePath: string): BundleAnalysis | null {
  try {
    if (!fs.existsSync(filePath)) {
      console.log(`❌ Rsdoctor data file not found: ${filePath}`);
      console.log(`📁 Current working directory: ${process.cwd()}`);
      console.log(`📂 Available files in current directory:`);
      try {
        const files = fs.readdirSync(process.cwd());
        files.forEach((file) => console.log(`  - ${file}`));
      } catch (e) {
        console.log(`  Error reading directory: ${e}`);
      }
      return null;
    }

    const data: RsdoctorData = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const { assets, chunks } = data.data.chunkGraph;
    const excludedExtensions = [
      '.js.map',
      '.css.map',
      '.ts.map',
      '.LICENSE.txt',
    ];

    let totalSize = 0;
    let jsSize = 0;
    let cssSize = 0;
    let htmlSize = 0;
    let otherSize = 0;
    let totalGzipSize = 0;
    let jsGzipSize = 0;
    let cssGzipSize = 0;
    let htmlGzipSize = 0;
    let otherGzipSize = 0;
    let hasGzipSize = false;

    const assetAnalysis = assets.reduce(
      (
        acc: Array<{
          path: string;
          size: number;
          gzipSize?: number;
          type: 'js' | 'css' | 'html' | 'other';
        }>,
        asset,
      ) => {
        if (excludedExtensions.some((ext) => asset.path.endsWith(ext)))
          return acc;

        totalSize += asset.size;
        const gzipSize = getAssetGzipSize(asset, filePath);
        if (typeof gzipSize === 'number') {
          totalGzipSize += gzipSize;
          hasGzipSize = true;
        }

        let type: 'js' | 'css' | 'html' | 'other' = 'other';
        if (asset.path.endsWith('.js')) {
          type = 'js';
          jsSize += asset.size;
          if (typeof gzipSize === 'number') jsGzipSize += gzipSize;
        } else if (asset.path.endsWith('.css')) {
          type = 'css';
          cssSize += asset.size;
          if (typeof gzipSize === 'number') cssGzipSize += gzipSize;
        } else if (asset.path.endsWith('.html')) {
          type = 'html';
          htmlSize += asset.size;
          if (typeof gzipSize === 'number') htmlGzipSize += gzipSize;
        } else {
          otherSize += asset.size;
          if (typeof gzipSize === 'number') otherGzipSize += gzipSize;
        }

        acc.push({ path: asset.path, size: asset.size, gzipSize, type });
        return acc;
      },
      [],
    );

    const chunkAnalysis = chunks.map((chunk) => ({
      name: chunk.name,
      size: chunk.size,
      isInitial: chunk.initial,
    }));

    return {
      totalSize,
      jsSize,
      cssSize,
      htmlSize,
      otherSize,
      totalGzipSize: hasGzipSize ? totalGzipSize : undefined,
      jsGzipSize: hasGzipSize ? jsGzipSize : undefined,
      cssGzipSize: hasGzipSize ? cssGzipSize : undefined,
      htmlGzipSize: hasGzipSize ? htmlGzipSize : undefined,
      otherGzipSize: hasGzipSize ? otherGzipSize : undefined,
      assets: assetAnalysis,
      chunks: chunkAnalysis,
    };
  } catch (error) {
    console.error(`Failed to parse rsdoctor data from ${filePath}:`, error);
    return null;
  }
}

export function loadSizeData(filePath: string): SizeData | null {
  try {
    if (!fs.existsSync(filePath)) {
      console.log(`Size data file not found: ${filePath}`);
      return null;
    }

    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));

    if (!data.totalSize && data.files) {
      data.totalSize = data.files.reduce(
        (sum: number, file: any) => sum + (file.size || 0),
        0,
      );
    }
    if (
      !data.totalGzipSize &&
      data.files?.some((file: any) => typeof file.gzipSize === 'number')
    ) {
      data.totalGzipSize = data.files.reduce(
        (sum: number, file: any) => sum + (file.gzipSize || 0),
        0,
      );
    }

    return data;
  } catch (error) {
    console.error(`Failed to load size data from ${filePath}:`, error);
    return null;
  }
}

export function calculateDiff(
  current: number,
  baseline: number,
): { value: string; emoji: string } {
  if (!baseline || baseline === 0 || isNaN(baseline)) {
    return { value: '0', emoji: '❓' };
  }

  if (isNaN(current)) {
    return { value: '0', emoji: '❓' };
  }

  const diff = current - baseline;

  // If diff is 0, just return "0"
  if (diff === 0) {
    return { value: '0', emoji: '' };
  }

  const percent = (diff / baseline) * 100;

  if (Math.abs(percent) < 1) {
    // For small changes, still show + sign if it's an increase
    if (diff > 0) {
      return {
        value: `+${formatBytes(diff)} (${percent.toFixed(1)}%)`,
        emoji: '',
      };
    } else {
      return {
        value: `${formatBytes(diff)} (${percent.toFixed(1)}%)`,
        emoji: '',
      };
    }
  } else if (diff > 0) {
    return {
      value: `+${formatBytes(diff)} (+${percent.toFixed(1)}%)`,
      emoji: '📈',
    };
  } else {
    return {
      value: `${formatBytes(diff)} (${percent.toFixed(1)}%)`,
      emoji: '📉',
    };
  }
}

/**
 * Generate markdown for a single project with project title
 */
export function generateProjectMarkdown(
  projectName: string,
  filePath: string,
  current: BundleAnalysis,
  baseline?: BundleAnalysis,
  baselineCommitHash?: string | null,
  baselinePRs?: Array<{ number: number; title: string; url: string }>,
): string {
  let markdown = `### 📁 ${projectName}\n\n`;
  markdown += `**Path:** \`${filePath}\`\n\n`;

  if (!baseline) {
    markdown +=
      '> ⚠️ **No baseline data found** - Unable to perform comparison analysis\n\n';
  } else if (baselineCommitHash) {
    const commitLink = `${process.env.GITHUB_SERVER_URL || 'https://github.com'}/${process.env.GITHUB_REPOSITORY}/commit/${baselineCommitHash}`;
    let baselineInfo = `> 📌 **Baseline Commit:** [\`${baselineCommitHash}\`](${commitLink})`;

    // Add PR links if available
    if (baselinePRs && baselinePRs.length > 0) {
      const prLinks = baselinePRs
        .map((pr) => `[#${pr.number}](${toGitHubRedirectUrl(pr.url)})`)
        .join(', ');
      baselineInfo += ` | **PR:** ${prLinks}`;
    }

    markdown += `${baselineInfo}\n\n`;
  }

  markdown += '| Metric | Current | Baseline | Change |\n';
  markdown += '|--------|---------|----------|--------|\n';
  markdown += `| 📊 Total Size | ${formatBytes(current.totalSize)} | ${baseline ? formatBytes(baseline.totalSize) : '-'} | ${baseline ? calculateDiff(current.totalSize, baseline.totalSize).value : '-'} |\n`;
  markdown += `| 🗜️ Gzip Size | ${formatOptionalBytes(current.totalGzipSize)} | ${baseline ? formatOptionalBytes(baseline.totalGzipSize) : '-'} | ${baseline ? calculateOptionalDiff(current.totalGzipSize, baseline.totalGzipSize) : '-'} |\n`;
  markdown += `| 📄 JavaScript | ${formatBytes(current.jsSize)} | ${baseline ? formatBytes(baseline.jsSize) : '-'} | ${baseline ? calculateDiff(current.jsSize, baseline.jsSize).value : '-'} |\n`;
  markdown += `| 🎨 CSS | ${formatBytes(current.cssSize)} | ${baseline ? formatBytes(baseline.cssSize) : '-'} | ${baseline ? calculateDiff(current.cssSize, baseline.cssSize).value : '-'} |\n`;
  markdown += `| 🌐 HTML | ${formatBytes(current.htmlSize)} | ${baseline ? formatBytes(baseline.htmlSize) : '-'} | ${baseline ? calculateDiff(current.htmlSize, baseline.htmlSize).value : '-'} |\n`;
  markdown += `| 📁 Other Assets | ${formatBytes(current.otherSize)} | ${baseline ? formatBytes(baseline.otherSize) : '-'} | ${baseline ? calculateDiff(current.otherSize, baseline.otherSize).value : '-'} |\n`;
  markdown += '\n';

  return markdown;
}

export async function generateBundleAnalysisReport(
  current: BundleAnalysis,
  baseline?: BundleAnalysis,
  writeSummary: boolean = true,
  baselineCommitHash?: string | null,
  baselinePRs?: Array<{ number: number; title: string; url: string }>,
): Promise<void> {
  if (!baseline) {
    await summary
      .addRaw(
        '> ⚠️ **No baseline data found** - Unable to perform comparison analysis\n\n',
      )
      .addSeparator();
  } else {
    if (baselineCommitHash) {
      const commitLink = `${process.env.GITHUB_SERVER_URL || 'https://github.com'}/${process.env.GITHUB_REPOSITORY}/commit/${baselineCommitHash}`;
      let baselineInfo = `> 📌 **Baseline Commit:** [\`${baselineCommitHash}\`](${commitLink})`;

      // Add PR links if available
      if (baselinePRs && baselinePRs.length > 0) {
        const prLinks = baselinePRs
          .map((pr) => `[#${pr.number}](${toGitHubRedirectUrl(pr.url)})`)
          .join(', ');
        baselineInfo += ` | **PR:** ${prLinks}`;
      }

      await summary.addRaw(`${baselineInfo}\n\n`);
    }
    await summary.addSeparator();
  }

  const mainTable = [
    [
      { data: 'Metric', header: true },
      { data: 'Current', header: true },
      { data: 'Baseline', header: true },
      { data: 'Change', header: true },
    ],
    [
      { data: '📊 Total Size', header: false },
      { data: formatBytes(current.totalSize), header: false },
      {
        data: baseline
          ? formatBytes(baseline.totalSize)
          : formatBytes(current.totalSize),
        header: false,
      },
      {
        data: baseline
          ? calculateDiff(current.totalSize, baseline.totalSize).value
          : '0',
        header: false,
      },
    ],
    [
      { data: '🗜️ Gzip Size', header: false },
      { data: formatOptionalBytes(current.totalGzipSize), header: false },
      {
        data: baseline
          ? formatOptionalBytes(baseline.totalGzipSize)
          : formatOptionalBytes(current.totalGzipSize),
        header: false,
      },
      {
        data: baseline
          ? calculateOptionalDiff(current.totalGzipSize, baseline.totalGzipSize)
          : '0',
        header: false,
      },
    ],
    [
      { data: '📄 JavaScript', header: false },
      { data: formatBytes(current.jsSize), header: false },
      {
        data: baseline
          ? formatBytes(baseline.jsSize)
          : formatBytes(current.jsSize),
        header: false,
      },
      {
        data: baseline
          ? calculateDiff(current.jsSize, baseline.jsSize).value
          : '0',
        header: false,
      },
    ],
    [
      { data: '🎨 CSS', header: false },
      { data: formatBytes(current.cssSize), header: false },
      {
        data: baseline
          ? formatBytes(baseline.cssSize)
          : formatBytes(current.cssSize),
        header: false,
      },
      {
        data: baseline
          ? calculateDiff(current.cssSize, baseline.cssSize).value
          : '0',
        header: false,
      },
    ],
    [
      { data: '🌐 HTML', header: false },
      { data: formatBytes(current.htmlSize), header: false },
      {
        data: baseline
          ? formatBytes(baseline.htmlSize)
          : formatBytes(current.htmlSize),
        header: false,
      },
      {
        data: baseline
          ? calculateDiff(current.htmlSize, baseline.htmlSize).value
          : '0',
        header: false,
      },
    ],
    [
      { data: '📁 Other Assets', header: false },
      { data: formatBytes(current.otherSize), header: false },
      {
        data: baseline
          ? formatBytes(baseline.otherSize)
          : formatBytes(current.otherSize),
        header: false,
      },
      {
        data: baseline
          ? calculateDiff(current.otherSize, baseline.otherSize).value
          : '0',
        header: false,
      },
    ],
  ];

  await summary.addTable(mainTable).addSeparator();

  await summary.addSeparator();

  // Only write summary if explicitly requested (default true for backward compatibility)
  if (writeSummary) {
    await summary.write();
  }

  console.log('✅ Bundle analysis report generated successfully');
}

export async function generateSizeReport(
  current: SizeData,
  baseline?: SizeData,
): Promise<void> {
  const reportTable = [
    [
      { data: 'Metric', header: true },
      { data: 'Current', header: true },
      { data: 'Baseline', header: true },
    ],
    [
      { data: '📊 Total Size', header: false },
      { data: formatBytes(current.totalSize), header: false },
      { data: baseline ? formatBytes(baseline.totalSize) : '0', header: false },
    ],
  ];

  if (
    typeof current.totalGzipSize === 'number' ||
    typeof baseline?.totalGzipSize === 'number'
  ) {
    reportTable.push([
      { data: '🗜️ Gzip Size', header: false },
      { data: formatOptionalBytes(current.totalGzipSize), header: false },
      {
        data: baseline ? formatOptionalBytes(baseline.totalGzipSize) : '0',
        header: false,
      },
    ]);
  }

  await summary.addTable(reportTable).addSeparator();

  if (current.files && current.files.length > 0) {
    await summary.addHeading('📄 File Details', 3);

    const hasFileGzipSize = current.files.some(
      (file) => typeof file.gzipSize === 'number',
    );
    const fileTable = [
      [
        { data: 'File', header: true },
        { data: 'Size', header: true },
        ...(hasFileGzipSize ? [{ data: 'Gzip Size', header: true }] : []),
      ],
    ];

    for (const file of current.files) {
      fileTable.push([
        { data: file.path, header: false },
        { data: formatBytes(file.size), header: false },
        ...(hasFileGzipSize
          ? [{ data: formatOptionalBytes(file.gzipSize), header: false }]
          : []),
      ]);
    }

    await summary.addTable(fileTable);
  }

  await summary.addSeparator();

  await summary.write();

  console.log('✅ Bundle size report card generated successfully');
}
