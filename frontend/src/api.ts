import type { Product } from "./data";
import { joinCatalog } from "./domain.mjs";
import { apiRequest, collectPages } from "./transport.mjs";
import {
  requestDiagnostic,
  type diagnosticResponse,
} from "./staff-auth-diagnostics.mjs";
declare global {
  interface Window {
    CUPBOARD_CONFIG?: { apiBaseUrl: string; staleAfterHours: number };
  }
}
export const config = window.CUPBOARD_CONFIG || {
  apiBaseUrl: "",
  staleAfterHours: 24,
};
export const isDemo = !config.apiBaseUrl;
export type RequestOptions = {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  timeout?: number;
  idempotencyKey?: string;
  responseType?: "blob";
  onResponse?: (
    response: ReturnType<typeof diagnosticResponse> | undefined,
  ) => void;
};
export const catalogPaths = ["/products", "/categories", "/inventory"] as const;
export type StaffCheckPath = "/health" | (typeof catalogPaths)[number];
export type StaffCheckResults = Partial<
  Record<StaffCheckPath, ReturnType<typeof requestDiagnostic>>
>;
type OnStaffCheck = (
  path: StaffCheckPath,
  result: ReturnType<typeof requestDiagnostic>,
) => void;

async function observeStaffCheck<T>(
  run: (onResponse?: RequestOptions["onResponse"]) => Promise<T>,
  path: StaffCheckPath,
  onCheck?: OnStaffCheck,
): Promise<T> {
  if (!onCheck) return run();
  let response: ReturnType<typeof diagnosticResponse> | undefined;
  try {
    const data = await run((result) => {
      response = result;
    });
    onCheck(path, requestDiagnostic(response, true));
    return data;
  } catch (error) {
    onCheck(
      path,
      requestDiagnostic(
        response,
        false,
        error instanceof Error ? error.name : "",
      ),
    );
    throw error;
  }
}
export async function request(
  path: string,
  token = "",
  signal?: AbortSignal,
  options: RequestOptions = {},
): Promise<any> {
  if (!config.apiBaseUrl) throw new Error("The backend is not connected yet.");
  return apiRequest(config.apiBaseUrl, path, token, {
    ...options,
    signal,
  });
}
export async function checkBackendHealth(
  onCheck?: OnStaffCheck,
): Promise<void> {
  return observeStaffCheck(
    async (onResponse) => {
      try {
        const { data } = await request("/health", "", undefined, {
          onResponse,
        });
        if (data?.status !== "ok" || data.database !== "connected")
          throw new Error(
            "The backend did not report a healthy database connection.",
          );
      } catch (error) {
        if (onCheck) throw error;
        const message = error instanceof Error ? ` ${error.message}` : "";
        throw new Error(`Backend health check failed.${message}`);
      }
    },
    "/health",
    onCheck,
  );
}
export async function allPages(
  path: string,
  token: string,
  signal?: AbortSignal,
  onResponse?: RequestOptions["onResponse"],
): Promise<any[]> {
  return collectPages((route: string) => {
    onResponse?.(undefined);
    return request(route, token, signal, { onResponse });
  }, path);
}
export async function getCatalog(
  token = "",
  signal?: AbortSignal,
  onCheck?: OnStaffCheck,
): Promise<Product[]> {
  const loads = catalogPaths.map((path) =>
    observeStaffCheck(
      (onResponse) => allPages(path, token, signal, onResponse),
      path,
      onCheck,
    ),
  );
  if (onCheck) await Promise.allSettled(loads);
  const [products, categories, inventory] = await Promise.all(loads);
  return joinCatalog(products, categories, inventory);
}

export type InventoryArea = {
  id: string;
  name: string;
  archivedAt: string | null;
};
export type CaptureSession = {
  id: string;
  mode: "individual" | "full";
  createdAt: string;
  isOwner: boolean;
  closedAt: string | null;
};
export type PhotoReceipt = {
  id: string;
  areaId: string;
  sessionId: string;
  createdAt: string;
  photos: {
    position: number;
    contentType: string;
    size: number;
    sha256: string;
  }[];
};
const sessionPath = "/inventory/scan-sessions";
const receiptsPath = "/inventory/photo-receipts";

export async function getCaptureSession(
  id: string,
  token: string,
  signal?: AbortSignal,
): Promise<CaptureSession & { areaIds: string[] }> {
  return (
    await request(`${sessionPath}/${encodeURIComponent(id)}`, token, signal)
  ).data;
}

export async function startCaptureSession(
  areaId: string,
  key: string,
  token: string,
): Promise<CaptureSession> {
  return (
    await request(sessionPath, token, undefined, {
      method: "POST",
      body: { mode: "individual", areaIds: [areaId] },
      idempotencyKey: key,
    })
  ).data;
}

export async function sendPhotoReceipt(
  files: File[],
  areaId: string,
  sessionId: string,
  key: string,
  token: string,
): Promise<PhotoReceipt> {
  const body = new FormData();
  body.append("areaId", areaId);
  body.append("sessionId", sessionId);
  files.forEach((file) => body.append("images", file));
  const { data } = await request(receiptsPath, token, undefined, {
    method: "POST",
    body,
    idempotencyKey: key,
    timeout: 120000,
  });
  if (
    !data?.id ||
    !Array.isArray(data.photos) ||
    data.photos.length !== files.length
  )
    throw new Error("Unexpected photo receipt");
  return data;
}

export async function findPhotoReceipt(
  id: string,
  token: string,
): Promise<PhotoReceipt> {
  return (await request(`${receiptsPath}/${encodeURIComponent(id)}`, token))
    .data;
}

export function getReceiptPhoto(
  id: string,
  position: number,
  token: string,
): Promise<Blob> {
  return request(
    `${receiptsPath}/${encodeURIComponent(id)}/photos/${position}`,
    token,
    undefined,
    {
      responseType: "blob",
    },
  );
}

export type ReviewItem = {
  id: string;
  productName: string | null;
  productId: number | null;
  categoryId: number | null;
  isNewProduct: boolean;
  quantity: number | null;
  unit: string | null;
  initialAreaQuantity: number | null;
  confirmed: boolean;
  excluded: boolean;
  expirationDate: string | null;
  brand?: string | null;
  packageSize?: string | null;
  variation?: string | null;
  warnings?: string[];
};
export type ScanRecord = {
  id: string;
  area: string;
  status: string;
  items: ReviewItem[];
  createdAt: string;
  errorCode?: string | null;
  analysis?: { warnings?: string[] };
};
export async function getScan(id: string, token: string): Promise<ScanRecord> {
  return (await request(`/inventory/scans/${encodeURIComponent(id)}`, token))
    .data;
}
export async function uploadScan(
  files: File[],
  area: string,
  key: string,
  token: string,
): Promise<ScanRecord> {
  const body = new FormData();
  body.append("area", area);
  files.forEach((f) => body.append("images", f));
  return (
    await request("/inventory/scans", token, undefined, {
      method: "POST",
      body,
      idempotencyKey: key,
      timeout: 120000,
    })
  ).data;
}
export async function reviewItem(
  scanId: string,
  item: ReviewItem,
  token: string,
): Promise<ScanRecord> {
  const {
    productId,
    categoryId,
    isNewProduct,
    productName,
    quantity,
    unit,
    initialAreaQuantity,
    excluded,
    expirationDate,
  } = item;
  const body = excluded
    ? { excluded: true, confirmed: false }
    : {
        productId,
        categoryId,
        isNewProduct,
        productName,
        quantity,
        unit,
        initialAreaQuantity,
        expirationDate,
        excluded: false,
        confirmed: true,
      };
  return (
    await request(
      `/inventory/scans/${encodeURIComponent(scanId)}/items/${encodeURIComponent(item.id)}`,
      token,
      undefined,
      { method: "PATCH", body },
    )
  ).data;
}
export async function decideScan(
  id: string,
  decision: "approve" | "reject",
  token: string,
): Promise<ScanRecord> {
  return (
    await request(
      `/inventory/scans/${encodeURIComponent(id)}/${decision}`,
      token,
      undefined,
      { method: "POST" },
    )
  ).data;
}
