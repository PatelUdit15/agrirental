# Requirements Specification — Agri Equipment Rental Management System

**Product Name:** KrishiSetu (Dharti Agri Rentals ERP)  
**Tagline:** *From the first farmer inquiry to the final payment after harvest.*  
**Status:** Planning & Shared Foundation Phase  
**Target Business:** Dharti Agri Rentals, Indore, Madhya Pradesh, India

---

## 1. Business Context

Dharti Agri Rentals provides agricultural machinery and small-tool rentals to approximately **1,200 farmers across 40 villages** near Indore. The two primary crop cycles are:

- **Soybean** — Monsoon (Kharif) season
- **Wheat** — Winter (Rabi) season

Most farmers are smallholders without the capital to purchase heavy machinery, relying on rentals from inquiry through post-harvest settlement.

### Baseline Fleet & Workforce

| Resource | Quantity | Standard Rate | Billing Unit | Notes |
|---|---:|---:|---|---|
| Tractors | 8 | ₹1,000/hour (with Rotavator) | Per hour | Operator + diesel included |
| Seed Drills | 5 | ₹900/acre | Per acre | Requires tractor + seed drill + operator |
| Combine Harvesters | 2 | ₹2,000/acre | Per acre | Operator included |
| Straw Reapers | 2 | Configurable (unspecified) | Configurable | Post-harvest residue collection; linked to harvester jobs |
| Rotavators | Configurable | Bundled in Tractor + Rotavator rate | Per hour | Attachment for tractors |
| Small Tools | Configurable | ₹300/day + ₹1,000 refundable deposit | Per day | Battery sprayers, water pumps; self-operated |
| Machine Operators | 10 | Configurable (illustrative: ₹150/hr) | Per approved hour | Attendance/leave integrated with scheduling |

---

## 2. Current Pain Points

| Manual Process | Operational Problem |
|---|---|
| Phone calls & missed calls | Booking requests are lost |
| WhatsApp voice notes | Requests are untracked and inconsistent |
| Physical diary | Hard to verify real-time availability |
| Paper records | Disputes over engine hours and field acreage |
| Manual khata ledger | Unclear outstanding dues and payment history |
| Manual scheduling | Double booking of machines and operators |
| Manual maintenance logs | Overdue servicing and mid-field breakdowns |
| Manual diesel notes | Poor visibility into fuel cost and anomalies |
| No central dashboard | Unknown machine-wise profitability and utilization |
| Manual tool checkout | Late returns, unrecorded damage, lost deposits |

---

## 3. Stakeholders & Roles (RBAC)

| Role | Primary Responsibilities |
|---|---|
| Owner / Super Admin | Full business overview, revenue, expenses, approvals, reports, configuration |
| Booking Manager / Receptionist | Farmer registration, inquiries, bookings, group requests, Hindi confirmations |
| Fleet Manager | Multi-resource scheduling, availability, queue management, weather rescheduling |
| Machine Operator | Assigned jobs, start/end meter readings, area, downtime reason, fuel logs, photos |
| Mechanic | Preventive maintenance tasks, breakdown repairs, repair logs, parts requests |
| Store / Inventory Manager | Small-tool checkout/check-in, deposit tracking, spare parts stock & suppliers |
| Finance Manager / Accountant | Invoices, payments, digital khata, payroll, loans/EMI, subsidy claims |
| Farmer | Optional login; primarily served via phone/WhatsApp/Hindi notifications |
| Farmer Group Leader / Sarpanch | Submits bulk bookings for multiple member families |

> **Design Note:** For hackathon/MVP delivery, staff roles may be consolidated operationally, while preserving RBAC permissions in the backend. Full app login is **not** mandatory for farmers.

---

## 4. Functional Requirements by Scenario

### FR-1: Calls Before the Monsoon (Farmer, Field, Inquiry & Group Booking)
- **FR-1.1** Maintain permanent farmer profiles (`FRM-XXXX`) searchable by mobile number, including village, district, preferred language (`Hindi`), group membership, booking/payment history, and outstanding balance.
- **FR-1.2** Maintain separate field/land records (`FLD-XXX`) linked to farmers, storing original area & unit (e.g., `12 Bigha`), district-specific conversion factor, standardized area in **acres**, crop, soil type, and optional GPS coordinates.
- **FR-1.3** Allow admin configuration of district-wise `bigha → acre` conversion factors (never hardcoded).
- **FR-1.4** Capture incoming requests as **Inquiries** across channels: Phone Call, Missed Call, WhatsApp Voice Note, WhatsApp Text, Walk-in, Group Request, and optional Online Booking.
- **FR-1.5** Support Farmer Groups (e.g., Sarpanch representing 20 families) with negotiated group rates and automatic generation of individual farmer bookings/jobs so fulfillment and billing remain per-farmer.

### FR-2: After the 100 mm Rain (Fleet, Multi-Resource Scheduling & Fair Queue)
- **FR-2.1** Maintain unique asset records (`TR-001`, `SD-001`, `CH-001`, `SR-001`, etc.) with status, engine hours, service history, compatibility, and rental rate config.
- **FR-2.2** Require simultaneous availability of **all required resources** per service:
  - Tractor + Rotavator → Tractor + Rotavator + Operator
  - Seed Drill → Tractor + Seed Drill + Operator
  - Combine Harvester → Harvester + Operator
  - Straw Reaper → Straw Reaper + compatible resources + Operator (as applicable)
  - Small Tools → Individual tool
- **FR-2.3** Prevent double booking atomically using PostgreSQL transactions, locking, and exclusion constraints, returning HTTP `409 Conflict` on overlap.
- **FR-2.4** Implement a transparent **First Come, First Served (FCFS)** queue and waitlist. Any priority override must require a reason and write an immutable audit log entry.
- **FR-2.5** Factor operator leaves/shifts, scheduled maintenance, active breakdowns, and village-to-village travel time buffers into scheduling availability.
- **FR-2.6** Support weather-based rescheduling: track rainfall alerts, identify affected bookings, suggest rescheduled slots, preserve original queue priority, and notify farmers in Hindi.

### FR-3: Stuck in the Black Soil (Operators, Field Jobs & Fuel Logs)
- **FR-3.1** Provide a mobile-friendly Operator workspace showing today's assigned jobs, farmer/field location, machine ID, hours, leave status, and earnings.
- **FR-3.2** Separate `Booking` (future reservation) from `Job` (actual field execution) with lifecycle: `CONFIRMED → ASSIGNED → DISPATCHED → ARRIVED → IN_PROGRESS → PENDING_VERIFICATION → COMPLETED`.
- **FR-3.3** Capture job execution proof: start/end timestamps, start/end engine meter readings, total engine hours, non-billable downtime with reason, approved billable hours, actual area covered, completion photo, and farmer verification.
- **FR-3.4** Separate total engine hours from approved billable hours. Downtime deductions require reason + manager/farmer approval.
- **FR-3.5** Record diesel fuel logs linked to machine, operator, and optionally job (quantity, price/litre, total cost, engine reading, receipt). Distinguish fuel **filling** from actual consumption.

### FR-4: Whitefly in August (Small Tools & Refundable Deposits)
- **FR-4.1** Track small-tool checkout with tool ID, farmer, checkout date, expected return date, daily rate, security deposit, condition, and checkout photo.
- **FR-4.2** Track check-in with actual return date, late days, damage assessment, return condition, return photo, late/damage fees, and deposit settlement.
- **FR-4.3** Maintain an overdue tools dashboard highlighting late returns and unreturned equipment.
- **FR-4.4** Account for security deposits as **refundable liabilities**, never as rental revenue.

### FR-5: Wheat Harvest in March (Maintenance, Breakdowns, Spares & Straw Reaper)
- **FR-5.1** Schedule preventive maintenance using configurable **engine-hour intervals** (and optional calendar intervals). Alert before due, mark overdue accurately, and block machine allocation during scheduled maintenance.
- **FR-5.2** Handle unexpected breakdowns: operator reports issue → machine immediately marked unavailable → mechanic assigned → affected bookings identified for rescheduling → spare parts checked → repair completed & inspected → machine available again.
- **FR-5.3** Preserve the completed portion of any interrupted job to avoid duplicate billing.
- **FR-5.4** Track spare parts inventory (stock level, min threshold, low/out-of-stock alerts, suppliers, stock-in/stock-out movements, compatibility, machine-wise consumption).
- **FR-5.5** Support **linked Straw Reaper booking** creation upon completion of a Combine Harvester job.

### FR-6: Owner After the Wheat Is Sold (Billing, Khata, Payroll, Loans, Subsidy & Analytics)
- **FR-6.1** Generate dynamic invoices from verified work and historical rate snapshots (`Per Hour`, `Per Acre`, `Per Day`, `Configurable`). Support consolidated invoices for multiple services per farmer.
- **FR-6.2** Keep tax/GST configuration editable per service (problem statement treats agricultural machine hire as GST-free; verify applicable rules before production).
- **FR-6.3** Support Cash, UPI, Bank Transfer, partial payments, and Credit / Pay After Harvest with one-to-many `payment_allocations` across invoices.
- **FR-6.4** Provide a **Farmer Digital Khata** (running ledger of debits, credits, and outstanding balance).
- **FR-6.5** Track operator payroll based on approved working hours, configurable rates, overtime/travel policy, advances, deductions, and payout status.
- **FR-6.6** Track equipment loans and EMI installments, separating **principal repayment** from **interest expense**.
- **FR-6.7** Track government subsidy claims (e.g., harvester 40% illustrative claim) through lifecycle: `DRAFT → SUBMITTED → VERIFICATION → APPROVED → RECEIVED`. Never hardcode statutory scheme limits.
- **FR-6.8** Provide an Owner Dashboard with consistent `Today / Week / Season` period filters (labeling point-in-time snapshots like current fleet status and total outstanding separately), machine-wise profitability, utilization %, village-wise receivables, and operational alerts.

### FR-7: Notifications & Communication
- **FR-7.1** Send/log simple Hindi notifications for booking confirmation, dispatch, weather reschedule, job assignment, breakdown, tool return reminder/overdue, payment reminder, maintenance due, low spare stock, and EMI due.
- **FR-7.2** Clearly distinguish **simulated** notifications from real external provider deliveries (SMS/WhatsApp Business API).

---

## 5. Non-Functional Requirements

- **Data Integrity:** All monetary values stored as `DECIMAL` (never floating point). Historical rates and conversion factors snapshotted on booking/invoice creation.
- **Concurrency:** Double-booking prevention enforced at the PostgreSQL database level (transactions, row locks, exclusion constraints).
- **Security:** JWT access/refresh authentication, `bcrypt` password hashing, strict backend RBAC middleware, Zod input validation, rate limiting, no committed secrets.
- **Auditability:** Immutable `audit_logs` for queue overrides, billing adjustments, deposit settlements, and permission changes.
- **Usability:** Responsive web portal for staff/owner; mobile-friendly view for operators; Hindi-friendly message templates for farmers.
- **Maintainability:** Modular monolith with clear boundaries across Core, Operations, Assets, and Finance.

---

## 6. Prioritization (MVP / Hackathon Roadmap)

| Priority | Scope |
|---|---|
| **P0 (Core End-to-End)** | Auth & RBAC, Farmers & Fields (bigha→acre), Equipment & Services, Inquiries & Bookings, Atomic Multi-Resource Scheduling + FCFS Queue, Job Execution, Small Tool Rental & Deposits, Maintenance & Breakdowns, Dynamic Billing & Digital Khata, Owner Dashboard |
| **P1 (Full Problem Statement Coverage)** | Group Bookings & Negotiated Rates, Fuel Management, Spare Parts Inventory, Linked Straw Reaper Booking, Hindi Notifications, Payroll / Loans / EMI / Subsidy, Weather Rescheduling |
| **P2 (Future / Differentiators)** | AI WhatsApp Voice-to-Booking (human-verified draft), Predictive Maintenance, Demand Forecasting, Fuel Anomaly Detection, Hindi AI Assistant, Multi-tenant SaaS (`tenant_id`) |

---

## 7. Open / Configurable Items

The following values are **not** specified in the problem statement and must remain configurable in the database or admin UI:

1. Straw reaper rental rate and required attachment/operator combination.
2. Rotavator and small-tool fleet quantities.
3. Operator wage rates, travel-hour pay, and overtime policy.
4. Small-tool late fee formula and grace period.
5. Exact district-wise `bigha → acre` conversion factors.
6. GST/tax eligibility rules per rental service.
7. Actual government subsidy rates, caps, and eligibility criteria.
