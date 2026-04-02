import type { ContentRequest, ContentResponse, ExtensionRequest, ExtensionResponse } from '@shared/types';

function isSupportedTabUrl(url: string | undefined): boolean {
  return Boolean(url && /^https?:\/\//i.test(url));
}

function normalizeMessagingError(error: unknown, tabUrl?: string): Error {
  const message = error instanceof Error ? error.message : String(error);

  if (message.includes('Extension context invalidated')) {
    return new Error('The extension was reloaded while this tab was open. Refresh the page, then try again.');
  }

  if (message.includes('Receiving end does not exist')) {
    if (!isSupportedTabUrl(tabUrl)) {
      return new Error('This page cannot be scanned. Open a regular website tab and try again.');
    }
    return new Error('The page connection is not ready yet. Refresh the page once and try scanning again.');
  }

  return error instanceof Error ? error : new Error(message);
}

function ensureNoRuntimeError<T>(response: T | { error?: string }, tabUrl?: string): T {
  if (
    response &&
    typeof response === 'object' &&
    'error' in response &&
    typeof response.error === 'string' &&
    response.error.trim()
  ) {
    throw normalizeMessagingError(new Error(response.error), tabUrl);
  }

  return response as T;
}

export async function sendRuntimeMessage<TResponse extends ExtensionResponse>(
  message: ExtensionRequest
): Promise<TResponse> {
  try {
    const response = await chrome.runtime.sendMessage(message);
    return ensureNoRuntimeError<TResponse>(response);
  } catch (error) {
    throw normalizeMessagingError(error);
  }
}

export async function sendMessageToActiveTab<TResponse extends ContentResponse>(
  message: ContentRequest
): Promise<TResponse> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    throw new Error('No active tab found.');
  }

  if (!isSupportedTabUrl(tab.url)) {
    throw new Error('This page cannot be scanned. Open a regular website tab and try again.');
  }

  try {
    const response = await chrome.tabs.sendMessage(tab.id, message);
    return ensureNoRuntimeError<TResponse>(response, tab.url);
  } catch (error) {
    throw normalizeMessagingError(error, tab.url);
  }
}

export async function sendMessageToTab<TResponse extends ContentResponse>(
  tabId: number,
  message: ContentRequest
): Promise<TResponse> {
  try {
    const response = await chrome.tabs.sendMessage(tabId, message);
    return ensureNoRuntimeError<TResponse>(response);
  } catch (error) {
    throw normalizeMessagingError(error);
  }
}