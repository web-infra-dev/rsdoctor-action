import * as path from 'path';
import { summary } from '@actions/core';
import {
  formatBytes,
  parseRsdoctorData,
  generateProjectMarkdown,
  generateBundleAnalysisReport,
} from '../report';
import { describe, it, expect } from 'rstack/test';

describe('Report Module', () => {
  const fixturesPath = path.join(__dirname, 'fixtures');
  const mockRsdoctorDataPath = path.join(fixturesPath, 'rsdoctor-data.json');

  describe('formatBytes', () => {
    it('should use the same units and precision as the Rsdoctor UI', () => {
      expect(formatBytes(0)).toBe('0 B');
      expect(formatBytes(999)).toBe('999 B');
      expect(formatBytes(1000)).toBe('1.00 KB');
      expect(formatBytes(32_610_000)).toBe('32.61 MB');
      expect(formatBytes(2_500_000_000)).toBe('2.50 GB');
      expect(formatBytes(-524_288)).toBe('-524.29 KB');
    });
  });

  describe('parseRsdoctorData', () => {
    it('should parse Rsdoctor data correctly', () => {
      const result = parseRsdoctorData(mockRsdoctorDataPath);
      expect(result).toBeDefined();
      expect(result?.totalSize).toBe(62914560);
      expect(result?.jsSize).toBe(52428800);
      expect(result?.cssSize).toBe(10485760);
      expect(result?.totalGzipSize).toBe(11534336);
      expect(result?.jsGzipSize).toBe(10485760);
      expect(result?.cssGzipSize).toBe(1048576);
      expect(result?.assets).toHaveLength(2);
      expect(result?.chunks).toHaveLength(1);
    });

    it('should return null for non-existent file', () => {
      const result = parseRsdoctorData('non-existent.json');
      expect(result).toBeNull();
    });

    describe('should exclude source maps and license files from size calculations', () => {
      it('should exclude .js.map, .css.map and .LICENSE.txt assets (fixture has 5, 3 should be excluded)', () => {
        const result = parseRsdoctorData(mockRsdoctorDataPath);
        expect(result?.assets).toHaveLength(2);
      });

      it('should not include source map or license file sizes in otherSize', () => {
        const result = parseRsdoctorData(mockRsdoctorDataPath);
        expect(result?.otherSize).toBe(0);
      });
    });
  });

  describe('generateProjectMarkdown', () => {
    const mockAnalysis = {
      totalSize: 1000 * 1000, // 1MB
      jsSize: 512 * 1000, // 512KB
      cssSize: 256 * 1000, // 256KB
      htmlSize: 128 * 1000, // 128KB
      otherSize: 128 * 1000, // 128KB
      totalGzipSize: 384 * 1000, // 384KB
      assets: [],
      chunks: [],
    };

    it('should generate markdown without baseline', () => {
      const markdown = generateProjectMarkdown(
        'test-project',
        'path/to/file.json',
        mockAnalysis,
      );
      expect(markdown).toContain('### 📁 test-project');
      expect(markdown).toContain('**Path:** `path/to/file.json`');
      expect(markdown).toContain('1.00 MB');
      expect(markdown).toContain('384.00 KB');
      expect(markdown).toContain('512.00 KB');
      expect(markdown).toContain('⚠️ **No baseline data found**');
      expect(markdown).toMatchSnapshot();
    });

    it('should generate markdown with baseline', () => {
      const baseline = {
        ...mockAnalysis,
        totalSize: 512 * 1000, // 512KB (smaller)
        totalGzipSize: 256 * 1000,
      };
      const markdown = generateProjectMarkdown(
        'test-project',
        'path/to/file.json',
        mockAnalysis,
        baseline,
      );
      expect(markdown).toContain('### 📁 test-project');
      expect(markdown).toContain('**Path:** `path/to/file.json`');
      expect(markdown).toContain('+488.00 KB');
      expect(markdown).not.toContain('⚠️ **No baseline data found**');
    });

    it('should include project name in title', () => {
      const markdown = generateProjectMarkdown(
        'my-app',
        'packages/my-app/dist/.rsdoctor/rsdoctor-data.json',
        mockAnalysis,
      );
      expect(markdown).toContain('### 📁 my-app');
      expect(markdown).toContain(
        'packages/my-app/dist/.rsdoctor/rsdoctor-data.json',
      );
    });
  });

  describe('generateBundleAnalysisReport', () => {
    const mockAnalysis = {
      totalSize: 1024 * 1024,
      jsSize: 512 * 1024,
      cssSize: 256 * 1024,
      htmlSize: 128 * 1024,
      otherSize: 128 * 1024,
      totalGzipSize: 384 * 1024,
      assets: [],
      chunks: [],
    };

    it('should generate report without baseline', async () => {
      await generateBundleAnalysisReport(mockAnalysis);
      expect(summary.addRaw).toHaveBeenCalledWith(
        '> ⚠️ **No baseline data found** - Unable to perform comparison analysis\n\n',
      );
    });

    it('should generate report with baseline', async () => {
      const baseline = {
        ...mockAnalysis,
        totalSize: 512 * 1024,
        totalGzipSize: 256 * 1024,
      };
      await generateBundleAnalysisReport(
        mockAnalysis,
        baseline,
        true,
        'abc123',
      );
      expect(summary.addRaw).toHaveBeenCalledWith(
        expect.stringMatching(/^> 📌 \*\*Baseline Commit:\*\*.*\n\n$/),
      );
    });
  });
});
