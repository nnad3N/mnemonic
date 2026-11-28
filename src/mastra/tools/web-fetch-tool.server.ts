import { createTool } from "@mastra/core/tools";
import { toStandardJsonSchema } from "@valibot/to-json-schema";
import { Result } from "better-result";
import MarkdownIt from "markdown-it";
import * as v from "valibot";

import { downloadUrl } from "@/lib/download-url.server";
import { ToolError } from "@/lib/errors/tool-error";
import { ImageMimeType } from "@/lib/file-validation";
import { extractFileText } from "@/lib/get-file.server";
import * as Kit from "@/lib/kit";
import { memoryKit } from "@/lib/memory-kit.server";
import { mnemonicRequestContextSchema } from "@/mastra/request-context.server";
import { FIRECRAWL_SCRAPE_TIMEOUT_MS, firecrawl } from "@/mastra/tools/firecrawl-client.server";

const inputSchema = v.object({
  url: v.pipe(v.string(), v.url()),
});

const outputSchema = v.object({
  url: v.pipe(v.string(), v.nonEmpty()),
  title: v.optional(v.string()),
  description: v.optional(v.string()),
  markdown: v.pipe(v.string(), v.nonEmpty()),
});

type WebFetchOutput = v.InferOutput<typeof outputSchema>;

/** Path extensions that Kreuzberg extracts; Firecrawl markdown scrape cannot. */
const DocumentPathExtension = Kit.literals.from()([
  "7z",
  "doc",
  "docx",
  "docm",
  "dotm",
  "dotx",
  "epub",
  "gz",
  "gzip",
  "msg",
  "odt",
  "ods",
  "pdf",
  "potx",
  "ppsx",
  "ppt",
  "pptm",
  "pptx",
  "rtf",
  "tar",
  "tgz",
  "xls",
  "xlsb",
  "xlsm",
  "xlsx",
  "xltm",
  "xltx",
  "zip",
]);

const isDocumentFetchUrl = (url: string): boolean => {
  if (!URL.canParse(url)) {
    return false;
  }

  const pathname = new URL(url).pathname;
  const lastSegment = pathname.split("/").pop() ?? "";
  const dot = lastSegment.lastIndexOf(".");

  if (dot <= 0 || dot === lastSegment.length - 1) {
    return false;
  }

  return DocumentPathExtension.is(lastSegment.slice(dot + 1).toLowerCase());
};

const isHtmlMimeType = (mimeType: string) =>
  mimeType === "text/html" || mimeType === "application/xhtml+xml";

const fetchDocumentUrl = async (url: string): Promise<Result<WebFetchOutput, ToolError>> => {
  const downloaded = (await downloadUrl({ url })).mapError(
    () => new ToolError({ message: "Could not download that file." }),
  );

  if (Result.isError(downloaded)) {
    return downloaded;
  }

  const { bytes, mimeType } = downloaded.value;

  if (ImageMimeType.is(mimeType)) {
    return Result.err(
      new ToolError({ message: "That URL is an image; it has no text to extract." }),
    );
  }

  if (isHtmlMimeType(mimeType)) {
    return Result.err(new ToolError({ message: "That URL is a web page, not the file itself." }));
  }

  const text = (
    await extractFileText(
      {
        bytes,
        displayName: url,
        fileId: url,
        mimeType,
        sizeBytes: bytes.byteLength,
      },
      {},
    )
  ).mapError(() => new ToolError({ message: "This file has no extractable text." }));

  if (Result.isError(text)) {
    return text;
  }

  const markdown = text.value.trim();

  if (!markdown) {
    return Result.err(new ToolError({ message: "This file has no extractable text." }));
  }

  return Result.ok({ url, markdown });
};

const fetchPageUrl = async (url: string): Promise<Result<WebFetchOutput, ToolError>> => {
  const documentResult = await Result.tryPromise({
    try: async () =>
      firecrawl.scrape(url, {
        formats: ["markdown"],
        onlyMainContent: true,
        timeout: FIRECRAWL_SCRAPE_TIMEOUT_MS,
      }),
    catch: (cause) =>
      new ToolError({
        message: "Could not fetch that URL. Check the link or search for an alternative page.",
        cause,
      }),
  });

  if (Result.isError(documentResult)) {
    return documentResult;
  }

  const document = documentResult.value;
  const markdown = document.markdown?.trim();

  if (!markdown) {
    return Result.err(
      new ToolError({ message: "The page was reached but no readable content was extracted." }),
    );
  }

  return Result.ok({
    url: document.metadata?.sourceURL ?? document.metadata?.url ?? url,
    title: document.metadata?.title,
    description: document.metadata?.description,
    markdown,
  });
};

const fetchUrl = async (url: string): Promise<Result<WebFetchOutput, ToolError>> => {
  if (isDocumentFetchUrl(url)) {
    return fetchDocumentUrl(url);
  }

  return fetchPageUrl(url);
};

const executeFetch = async (url: string): Promise<WebFetchOutput> => {
  const result = await fetchUrl(url);

  if (Result.isError(result)) {
    throw result.error;
  }

  return result.value;
};

export const webFetchTool = createTool({
  id: "web-fetch",
  inputSchema: toStandardJsonSchema(inputSchema),
  outputSchema: toStandardJsonSchema(outputSchema),
  description:
    "Fetches one URL: a web page as markdown, or a document (PDF, Office, zip) as extracted text.",
  execute: async ({ url }) => executeFetch(url),
});

const markdownIt = new MarkdownIt({ linkify: true });

const extractLinkUrls = (markdown: string): string[] => {
  const urls: string[] = [];

  for (const token of markdownIt.parse(markdown, {})) {
    if (token.type !== "inline") {
      continue;
    }

    for (const child of token.children ?? []) {
      if (child.type !== "link_open") {
        continue;
      }

      const href = child.attrGet("href");

      if (href !== null) {
        urls.push(String(href));
      }
    }
  }

  return urls;
};

export const isUserProvidedUrl = (url: string, texts: string[]): boolean => {
  const target = new URL(url).href;

  return texts
    .flatMap(extractLinkUrls)
    .some((href) => URL.canParse(href) && new URL(href).href === target);
};

export const userLinkWebFetchTool = createTool({
  id: "user-link-web-fetch",
  inputSchema: toStandardJsonSchema(inputSchema),
  outputSchema: toStandardJsonSchema(outputSchema),
  requestContextSchema: toStandardJsonSchema(mnemonicRequestContextSchema),
  description:
    "Fetches one URL: a web page as markdown, or a document (PDF, Office, zip) as extracted text. Only a link the user wrote in this conversation can be fetched.",
  execute: async ({ url }, { requestContext }) => {
    const listed = await Kit.get(memoryKit).listMessages({
      threadId: requestContext.get("threadId"),
      page: 0,
      perPage: false,
    });

    if (Result.isError(listed)) {
      throw new ToolError({ message: "User messages could not be read.", cause: listed.error });
    }

    const texts = listed.value.messages
      .filter((message) => message.role === "user")
      .flatMap((message) => message.content.parts)
      .filter((part) => part.type === "text")
      .map((part) => part.text);

    if (!isUserProvidedUrl(url, texts)) {
      throw new ToolError({
        message:
          "Not a link the user provided. Only links from the user's messages can be fetched.",
      });
    }

    return executeFetch(url);
  },
});
