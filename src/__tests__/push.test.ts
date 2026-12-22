import { summary } from '@actions/core';
import { afterEach, expect, it, rstest } from 'rstack/test';
import { uploadArtifact } from '../upload';

rstest.mock('fast-glob', () => ({
  default: async () => [
    'packages/first/dist/rsdoctor-data.json',
    'packages/second/dist/rsdoctor-data.json',
  ],
}));
rstest.mock('../upload', () => ({ uploadArtifact: rstest.fn() }));
rstest.mock('../report', () => ({
  enrichRsdoctorDataWithGzip: rstest.fn(),
  parseRsdoctorData: () => ({}),
  generateBundleAnalysisReport: rstest.fn(),
}));

afterEach(() => {
  rstest.unstubAllEnvs();
});

it('uploads push artifacts concurrently and keeps the summary in file order', async () => {
  rstest.stubEnv('GITHUB_EVENT_NAME', 'push');
  rstest.stubEnv('GITHUB_REF', 'refs/heads/main');
  let finishFirst!: () => void;
  const firstUpload = new Promise<void>((resolve) => {
    finishFirst = resolve;
  });
  rstest
    .mocked(uploadArtifact)
    .mockImplementationOnce(() => firstUpload.then(() => ({ id: 1 })))
    .mockResolvedValueOnce({ id: 2 });

  await import('../index');
  await rstest.waitFor(() => expect(uploadArtifact).toHaveBeenCalledTimes(2));
  expect(summary.write).not.toHaveBeenCalled();

  finishFirst();
  await rstest.waitFor(() => expect(summary.write).toHaveBeenCalledOnce());
  expect(summary.addHeading).toHaveBeenNthCalledWith(2, '📁 first', 3);
  expect(summary.addHeading).toHaveBeenNthCalledWith(3, '📁 second', 3);
});
