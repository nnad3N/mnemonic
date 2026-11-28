import { DownloadError, downloadBlob } from "@ai-sdk/provider-utils";
import { detectMimeType } from "@kreuzberg/node";
import type { UnhandledException } from "better-result";
import { Result, TaggedError } from "better-result";

const DOWNLOAD_TIMEOUT_MS = 30_000;
const DOWNLOAD_RETRY_DELAY_MS = 500;

export class DownloadUrlError extends TaggedError("DownloadUrlError")<{
  message: string;
}> {}

type DownloadedUrl = {
  bytes: Uint8Array;
  mimeType: string;
};

const isTransientDownloadError = ({ cause }: UnhandledException) => {
  if (!DownloadError.isInstance(cause)) {
    return false;
  }

  if (cause.statusCode === undefined) {
    return true;
  }

  return cause.statusCode === 429 || cause.statusCode >= 500;
};

type DownloadUrlInput = {
  abortSignal?: AbortSignal;
  url: string;
};

export const downloadUrl = async ({
  abortSignal,
  url,
}: DownloadUrlInput): Promise<Result<DownloadedUrl, DownloadUrlError>> => {
  const timeout = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);

  const blob = await Result.tryPromise(
    async ({ signal }) => downloadBlob(url, { abortSignal: signal }),
    {
      signal: abortSignal ? AbortSignal.any([timeout, abortSignal]) : timeout,
      retry: {
        times: 2,
        delayMs: DOWNLOAD_RETRY_DELAY_MS,
        backoff: "exponential",
        shouldRetry: isTransientDownloadError,
      },
    },
  );

  if (Result.isError(blob)) {
    return Result.err(new DownloadUrlError({ message: `"${url}" could not be downloaded.` }));
  }

  const bytes = Buffer.from(await blob.value.arrayBuffer());

  return Result.ok({ bytes, mimeType: detectMimeType(bytes) });
};
