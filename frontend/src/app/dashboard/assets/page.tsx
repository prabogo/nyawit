import type { Metadata } from "next";

import {
  assetContentUrl,
  fetchAssets,
  type Asset,
} from "@/lib/backend";
import { formatBytes } from "@/lib/format";
import { requirePortalSession } from "@/server/session";
import { Card as UiCard, CardBody, CardHeader, CardTitle, Input } from "@/components/ui";
import { CopyButton } from "@/components/copy-button";
import { FileDropInput } from "@/components/file-drop-input";
import { UploadIcon } from "@/components/icons";
import { Field } from "@/components/management";
import { SubmitButton, SubmitTextButton } from "@/components/submit-button";
import { PortalPageShell } from "@/components/suite-page";

import { deleteAssetAction, uploadAssetAction } from "../actions";

export const metadata: Metadata = {
  title: "Files",
};

export const dynamic = "force-dynamic";

export default async function AssetsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; search?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;

  const assetsResult = await fetchAssets(session.accessToken, {
    search: params.search,
  });
  const assets: Asset[] = assetsResult.ok ? assetsResult.data : [];

  return (
    <PortalPageShell
      session={session}
      section="assets"
      title="Files"
      description="Uploaded test files, addressed by id. Use them in uploadFile steps and recorder sessions."
      error={params.error}
    >
      <UiCard variant="filled" className="mt-6">
        <CardHeader>
          <CardTitle className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
            Upload a file
          </CardTitle>
        </CardHeader>
        <CardBody>
          <form action={uploadAssetAction} className="space-y-5">
            <input type="hidden" name="redirectTo" value="/dashboard/assets" />
            <FileDropInput name="file" required />
            <Field label="Display name" hint="Defaults to the file name.">
              <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                <div className="min-w-0 flex-1">
                  <Input name="name" placeholder="Name" />
                </div>
                <SubmitButton
                  pendingLabel="Uploading…"
                  className="h-9 shrink-0 px-5"
                  leftIcon={<UploadIcon className="h-4 w-4" />}
                >
                  Upload
                </SubmitButton>
              </div>
            </Field>
          </form>
        </CardBody>
      </UiCard>

      <div className="mt-6 rounded-xl border border-info-200 bg-info-50 px-4 py-3 text-xs leading-5 text-info-900 dark:border-info-900/60 dark:bg-info-900/20 dark:text-info-100">
        <p className="font-semibold">Using a file in a Playwright spec</p>
        <p className="mt-1">
          In the scenario builder, add an <strong>Upload file</strong> step and pick
          the file from this library. In a hand-written spec, copy the file&apos;s{" "}
          <strong>ID</strong> from the ID column below and pass it to{" "}
          <code className="font-mono">qa.uploadAsset</code>:
        </p>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-info-100 px-3 py-2 font-mono text-[11px] leading-4 text-info-900 dark:bg-info-900/30 dark:text-info-100">
          {`import { test, expect } from "../qa/fixture"\n\ntest("uploads a file", async ({ qa }) => {\n  await qa.uploadAsset('input[type="file"]', "asset_...")\n})`}
        </pre>
        <p className="mt-2">
          Only files referenced by a spec are copied into that run&apos;s workspace.
        </p>
      </div>

      <UiCard variant="filled" className="mt-8">
        <CardHeader>
          <CardTitle className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
            Library ({assets.length})
          </CardTitle>
        </CardHeader>
        <CardBody>
          {!assetsResult.ok ? (
            <p className="text-sm text-warning-700 dark:text-warning-300">
              {assetsResult.error}
            </p>
          ) : assets.length === 0 ? (
            <p className="rounded-xl border border-dashed border-neutral-300 bg-neutral-50 p-6 text-center text-sm text-neutral-600 dark:border-neutral-700 dark:bg-neutral-900/40 dark:text-neutral-400">
              No files yet. Upload one above to use it in an upload step.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  <tr>
                    <th className="py-2 pr-4">Name</th>
                    <th className="py-2 pr-4">ID</th>
                    <th className="py-2 pr-4">File</th>
                    <th className="py-2 pr-4">Type</th>
                    <th className="py-2 pr-4">Size</th>
                    <th className="py-2 pr-4">Uploaded</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                  {assets.map((asset) => (
                    <tr key={asset.id}>
                      <td className="py-2 pr-4 font-medium text-neutral-900 dark:text-neutral-100">
                        {asset.name}
                      </td>
                      <td className="py-2 pr-4">
                        <div className="flex items-center gap-1.5">
                          <code
                            title={asset.id}
                            className="max-w-[10rem] truncate font-mono text-xs text-neutral-500 dark:text-neutral-400"
                          >
                            {asset.id}
                          </code>
                          <CopyButton value={asset.id} label="Copy ID" />
                        </div>
                      </td>
                      <td className="py-2 pr-4 font-mono text-xs text-neutral-500 dark:text-neutral-400">
                        {asset.fileName}
                      </td>
                      <td className="py-2 pr-4 text-xs text-neutral-500 dark:text-neutral-400">
                        {asset.contentType}
                      </td>
                      <td className="py-2 pr-4 text-xs text-neutral-500 dark:text-neutral-400">
                        {formatBytes(asset.byteSize)}
                      </td>
                      <td className="py-2 pr-4 text-xs text-neutral-500 dark:text-neutral-400">
                        {asset.createdAt
                          ? new Date(asset.createdAt).toLocaleString()
                          : "unknown"}
                      </td>
                      <td className="py-2">
                        <div className="flex items-center gap-2">
                          <a
                            href={assetContentUrl(asset.id)}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs text-primary-600 hover:underline dark:text-primary-400"
                          >
                            Open
                          </a>
                          <form action={deleteAssetAction}>
                            <input type="hidden" name="assetId" value={asset.id} />
                            <input
                              type="hidden"
                              name="redirectTo"
                              value="/dashboard/assets"
                            />
                            <SubmitTextButton
                              pendingLabel="Deleting…"
                              className="text-xs text-error-600 hover:underline disabled:opacity-60 dark:text-error-400"
                            >
                              Delete
                            </SubmitTextButton>
                          </form>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </UiCard>
    </PortalPageShell>
  );
}
