# Kiro Spec — Requirements: Agri Equipment Rental System

Reference master specification: [docs/requirements.md](../../../docs/requirements.md)  
Reference business rules: [docs/business-rules.md](../../../docs/business-rules.md)

## Overview

Build **KrishiSetu (Dharti Agri Rentals ERP)**, a modular monolith serving 1,200 farmers across 40 villages near Indore, MP across four developer-owned modules: **Core**, **Operations**, **Assets**, and **Finance**.

## Acceptance Criteria (Scenario-Driven)

### 1. Core Management
- **WHEN** a returning farmer calls or sends a request, **THE SYSTEM SHALL** locate the farmer profile by phone number along with registered fields, group membership, and outstanding balance.
- **WHEN** a field is registered in `bigha`, **THE SYSTEM SHALL** preserve the original value/unit, snapshot the active district conversion factor, and store standardized `areaInAcres`.
- **WHEN** a group rate is active for a farmer group, **THE SYSTEM SHALL** resolve the negotiated rate for group bookings while keeping individual member jobs and invoices separate.
- **WHEN** an unauthorized role invokes a protected endpoint, **THE SYSTEM SHALL** reject it with HTTP `403 Forbidden`.

### 2. Rental Operations
- **WHEN** confirming a booking requiring multiple resources (e.g., Seed Drill = Tractor + Seed Drill + Operator), **THE SYSTEM SHALL** allocate all required resources atomically inside a PostgreSQL transaction.
- **WHEN** two concurrent requests target the same equipment or operator in overlapping time windows, **THE SYSTEM SHALL** commit exactly one request and reject the other with HTTP `409 Conflict` via PostgreSQL exclusion constraints.
- **WHEN** an operator is on approved leave or equipment is in maintenance/breakdown/travel buffer, **THE SYSTEM SHALL** exclude that resource from availability.
- **WHEN** a manager overrides queue priority, **THE SYSTEM SHALL** require a reason and write an immutable audit log entry.
- **WHEN** weather forces rescheduling, **THE SYSTEM SHALL** preserve the booking's original `queueTimestamp`.
- **WHEN** a job completes, **THE SYSTEM SHALL** record engine meter delta separately from approved billable hours (downtime requires reason + approval).
- **WHEN** a Combine Harvester job completes, **THE SYSTEM SHALL** support creating a linked Straw Reaper booking request referencing `parentJobId`.

### 3. Asset Management
- **WHEN** a small tool is checked out, **THE SYSTEM SHALL** collect and record the refundable security deposit in `deposits` as a **liability** (never revenue).
- **WHEN** a small tool is returned late or damaged, **THE SYSTEM SHALL** calculate late/damage fees, transition damaged tools to `UNDER_REPAIR`, and settle the deposit transparently.
- **WHEN** `currentEngineHours - lastServiceEngineHours >= serviceIntervalHours`, **THE SYSTEM SHALL** flag preventive maintenance as due/overdue.
- **WHEN** a breakdown is reported, **THE SYSTEM SHALL** mark the equipment `BREAKDOWN`, block new bookings, and flag overlapping confirmed bookings for rescheduling.
- **WHEN** a spare part stock-out exceeds `currentStock`, **THE SYSTEM SHALL** reject the movement and prevent negative inventory.

### 4. Finance & Analytics
- **WHEN** generating an invoice from verified jobs or tool rentals, **THE SYSTEM SHALL** use snapshot rates, `Prisma.Decimal` precision, configurable tax rate, and prevent duplicate billing.
- **WHEN** recording a partial payment, **THE SYSTEM SHALL** allocate it to one or more invoices via `payment_allocations` and update the Farmer Digital Khata balance accurately.
- **WHEN** recording an EMI payment, **THE SYSTEM SHALL** split `principalAmount` from `interestAmount`.
- **WHEN** viewing the Owner Dashboard with `Today`, `Week`, or `Season` filters, **THE SYSTEM SHALL** apply the period consistently to flow metrics and label snapshot metrics (fleet status, total outstanding) separately.
