import type { CaptionMode, CaptionProcessingResult, CaptionResult } from './caption';
import type { ImageCandidate, ScanSummary } from './image';
import type { ExtensionSettings, RecentScanRecord, ScanScope } from './settings';

export interface ScanPageRequest {
  type: 'SCAN_PAGE';
  payload?: {
    scope?: ScanScope;
    prioritizeFocused?: boolean;
    focusedOnly?: boolean;
  };
}

export interface ScanPageResponse {
  type: 'SCAN_PAGE_RESULT';
  payload: ScanSummary;
}

export interface RunAutomationRequest {
  type: 'RUN_AUTOMATION';
}

export interface RunAutomationResponse {
  type: 'RUN_AUTOMATION_RESULT';
  payload: {
    started: boolean;
  };
}

export interface GenerateCaptionsRequest {
  type: 'GENERATE_CAPTIONS';
  payload: {
    summary: ScanSummary;
    mode: CaptionMode;
  };
}

export interface GenerateCaptionsResponse {
  type: 'GENERATE_CAPTIONS_RESULT';
  payload: CaptionProcessingResult[];
}

export interface GenerateSingleCaptionRequest {
  type: 'GENERATE_SINGLE_CAPTION';
  payload: {
    candidate: ImageCandidate;
    mode: CaptionMode;
  };
}

export interface GenerateSingleCaptionResponse {
  type: 'GENERATE_SINGLE_CAPTION_RESULT';
  payload: CaptionProcessingResult;
}

export interface ApplyCaptionsRequest {
  type: 'APPLY_CAPTIONS';
  payload: CaptionResult[];
}

export interface ApplyCaptionsResponse {
  type: 'APPLY_CAPTIONS_RESULT';
  payload: {
    appliedCount: number;
    appliedIds: string[];
  };
}

export interface GetSettingsRequest {
  type: 'GET_SETTINGS';
}

export interface GetSettingsResponse {
  type: 'GET_SETTINGS_RESULT';
  payload: ExtensionSettings;
}

export interface SaveSettingsRequest {
  type: 'SAVE_SETTINGS';
  payload: ExtensionSettings;
}

export interface SaveSettingsResponse {
  type: 'SAVE_SETTINGS_RESULT';
  payload: ExtensionSettings;
}

export interface GetRecentScansRequest {
  type: 'GET_RECENT_SCANS';
}

export interface GetRecentScansResponse {
  type: 'GET_RECENT_SCANS_RESULT';
  payload: RecentScanRecord[];
}

export type ExtensionRequest =
  | GenerateCaptionsRequest
  | GenerateSingleCaptionRequest
  | GetSettingsRequest
  | SaveSettingsRequest
  | GetRecentScansRequest;

export type ExtensionResponse =
  | GenerateCaptionsResponse
  | GenerateSingleCaptionResponse
  | GetSettingsResponse
  | SaveSettingsResponse
  | GetRecentScansResponse;

export type ContentRequest = ScanPageRequest | ApplyCaptionsRequest | RunAutomationRequest;
export type ContentResponse = ScanPageResponse | ApplyCaptionsResponse | RunAutomationResponse;