// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Jan Bartels

import { Location } from './location';
import { Severity } from './severity';
import { ProblemTag } from './problemTag';

export interface ProblemRelatedLocation {
  readonly location: Location;
  readonly message: string;
}

export interface ProblemOptions {
  readonly relatedLocations?: readonly ProblemRelatedLocation[];
  readonly code?: string;
  readonly tags?: readonly ProblemTag[];
  /** Stable execution identity for diagnostics with proven include provenance. */
  readonly includeOccurrenceId?: string;
}

export class Problem {

  readonly relatedLocations?: readonly ProblemRelatedLocation[] | undefined;
  readonly location: Location;
  readonly message: string;
  readonly severity: Severity;
  readonly code?: string | undefined;
  readonly tags?: readonly ProblemTag[] | undefined;
  readonly includeOccurrenceId?: string | undefined;

  private constructor(
    location: Location,
    message: string,
    severity: Severity,
    options?: ProblemOptions
  ) {
    this.location = location;
    this.message = message;
    this.severity = severity;
    this.code = options?.code;
    this.relatedLocations = options?.relatedLocations;
    this.tags = options?.tags;
    this.includeOccurrenceId = options?.includeOccurrenceId;
  }

  /** Add proven include provenance without changing location, severity or code. */
  withIncludeOccurrenceId(id: string): Problem {
    if (this.includeOccurrenceId !== undefined) return this;
    return new Problem(this.location, this.message, this.severity, {
      ...(this.code !== undefined && { code: this.code }),
      ...(this.tags !== undefined && { tags: this.tags }),
      ...(this.relatedLocations !== undefined && { relatedLocations: this.relatedLocations }),
      includeOccurrenceId: id
    });
  }

  private static create(
    location: Location,
    message: string,
    severity: Severity,
    options?: ProblemOptions
  ): Problem {
    return new Problem(location, message, severity, options);
  }

  static error(
    location: Location,
    message: string,
    options?: ProblemOptions
  ): Problem {
    return new Problem(location, message, Severity.Error, options);
  }

  static warning(
    location: Location,
    message: string,
    options?: ProblemOptions
  ): Problem {
    return new Problem(location, message, Severity.Warning, options);
  }

  static info(
    location: Location,
    message: string,
    options?: ProblemOptions
  ): Problem {
    return new Problem(location, message, Severity.Info, options);
  }

  static hint(
    location: Location,
    message: string,
    options?: ProblemOptions
  ): Problem {
    return new Problem(location, message, Severity.Hint, options);
  }
}
