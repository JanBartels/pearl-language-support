// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import {
  InitializeParams,
  DidChangeConfigurationNotification
} from 'vscode-languageserver/node';
import { Connection } from 'vscode-languageserver/node';
import { PearlSettings, defaultSettings } from './pearlSettings';
import { diagnosticSuppressionConfigurationSection, disableUnusedSymbolConfigurationSection, disableCharTruncationConfigurationSection, diagnosticSuppressionConfigurationSections } from '../../shared/diagnosticSuppressionConfigurationProtocol';
import { normalizeTranslationUnitDiscoveryDepth } from './translationUnitDiscoverySettings';

/** Project only declared analysis fields from the full pearl configuration. */
function analysisSettings(value: PearlSettings | undefined | null): PearlSettings {
  const settings = value ?? defaultSettings;
  return {
    maxNumberOfProblems: settings.maxNumberOfProblems,
    traceServer: settings.traceServer,
    ...(settings.compilerFamily === undefined ? {} : { compilerFamily: settings.compilerFamily }),
    macros: settings.macros
  };
}

export class SettingsManager {

  private hasConfigurationCapability = false;
  private globalSettings: PearlSettings = defaultSettings;
  private documentSettings: Map<string, Promise<PearlSettings>> = new Map();
  private folderDiscoveryDepths = new Map<string, Promise<number>>();
  private globalDiscoveryDepth = 0;
  private globalDiagnosticSuppression: unknown = [];
  private globalDisableUnusedSymbol: unknown = false;
  private globalDisableCharTruncation: unknown = false;

  constructor(private connection: Connection) {}

  initialize(params: InitializeParams): void {
    const capabilities = params.capabilities;

    this.hasConfigurationCapability = !!(
      capabilities.workspace &&
      capabilities.workspace.configuration
    );
  }

  registerConfigurationListener(): void {
    if (!this.hasConfigurationCapability) return;

    // Separate registration lets the VS Code middleware route presentation-only
    // changes without invalidating analyses. Other clients use the normal fallback.
    this.connection.client.register(
      DidChangeConfigurationNotification.type,
      { section: ['pearl.analysis.workerCount', 'pearl.maxNumberOfProblems',
        'pearl.trace.server', 'pearl.compilerFamily', 'pearl.macros',
        'pearl.translationUnits.discoveryDepth'] }
    );
    this.connection.client.register(
      DidChangeConfigurationNotification.type,
      { section: [...diagnosticSuppressionConfigurationSections] }
    );
  }

  async getDocumentSettings(resource: string): Promise<PearlSettings> {
    if (!this.hasConfigurationCapability) {
      return this.globalSettings;
    }

    const cached = this.documentSettings.get(resource);
    if (cached) return cached;
    const result = Promise.resolve(this.connection.workspace.getConfiguration({
      scopeUri: resource,
      section: 'pearl'
    })).then(analysisSettings);
    this.documentSettings.set(resource, result);
    return result;
  }

  /** Resource-scoped LSP discovery setting, deliberately not part of PearlSettings. */
  getTranslationUnitDiscoveryDepth(folderUri: string): Promise<number> {
    if (!this.hasConfigurationCapability) return Promise.resolve(this.globalDiscoveryDepth);

    let result = this.folderDiscoveryDepths.get(folderUri);
    if (!result) {
      result = (async () => {
        try {
          const value = await this.connection.workspace.getConfiguration({
            scopeUri: folderUri,
            section: 'pearl.translationUnits.discoveryDepth'
          });
          return normalizeTranslationUnitDiscoveryDepth(value);
        } catch (error) {
          this.folderDiscoveryDepths.delete(folderUri);
          throw error;
        }
      })();
      this.folderDiscoveryDepths.set(folderUri, result);
    }
    return result;
  }

  /** Presentation-only configuration; never put it in PearlSettings or a worker request. */
  getDiagnosticSuppressionSettings(folderUri?: string): Promise<unknown> {
    if (!this.hasConfigurationCapability) return Promise.resolve(this.globalDiagnosticSuppression);
    return this.connection.workspace.getConfiguration({
      ...(folderUri === undefined ? {} : { scopeUri: folderUri }),
      section: diagnosticSuppressionConfigurationSection
    });
  }

  getDisableUnusedSymbol(folderUri?: string): Promise<unknown> {
    if (!this.hasConfigurationCapability) return Promise.resolve(this.globalDisableUnusedSymbol);
    return this.connection.workspace.getConfiguration({
      ...(folderUri === undefined ? {} : { scopeUri: folderUri }),
      section: disableUnusedSymbolConfigurationSection
    });
  }

  getDisableCharTruncation(folderUri?: string): Promise<unknown> {
    if (!this.hasConfigurationCapability) return Promise.resolve(this.globalDisableCharTruncation);
    return this.connection.workspace.getConfiguration({
      ...(folderUri === undefined ? {} : { scopeUri: folderUri }),
      section: disableCharTruncationConfigurationSection
    });
  }

  handleConfigurationChange(settings: any): void {
    if (this.hasConfigurationCapability) {
      this.documentSettings.clear();
      this.folderDiscoveryDepths.clear();
    } else {
      this.globalSettings =
        analysisSettings(settings?.pearl);
      this.globalDiagnosticSuppression = settings?.pearl?.diagnostics?.disable;
      this.globalDisableUnusedSymbol = settings?.pearl?.diagnostics?.disableUnusedSymbol;
      this.globalDisableCharTruncation = settings?.pearl?.diagnostics?.disableCharTruncation;
      this.globalDiscoveryDepth = normalizeTranslationUnitDiscoveryDepth(
        settings?.pearl?.translationUnits?.discoveryDepth
      );
    }
  }

  clearDocument(resource: string): void {
    this.documentSettings.delete(resource);
  }

  clearAll(): void {
    this.documentSettings.clear();
    this.folderDiscoveryDepths.clear();
  }
}
