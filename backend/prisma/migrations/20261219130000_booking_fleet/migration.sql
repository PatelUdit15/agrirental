-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "CommunicationPreference" AS ENUM ('PHONE', 'WHATSAPP', 'SMS', 'IN_PERSON');

-- CreateEnum
CREATE TYPE "LandUnit" AS ENUM ('ACRE', 'BIGHA', 'HECTARE', 'SQUARE_METER');

-- CreateEnum
CREATE TYPE "InquirySource" AS ENUM ('PHONE_CALL', 'MISSED_CALL', 'WHATSAPP_TEXT', 'WHATSAPP_VOICE', 'WALK_IN', 'VILLAGE_REP');

-- CreateEnum
CREATE TYPE "InquiryStatus" AS ENUM ('NEW', 'CONTACTED', 'FOLLOW_UP', 'CONVERTED', 'CLOSED', 'LOST');

-- CreateEnum
CREATE TYPE "service_billing_unit" AS ENUM ('PER_HOUR', 'PER_ACRE', 'PER_DAY');

-- CreateEnum
CREATE TYPE "ResourceKind" AS ENUM ('TRACTOR', 'ROTAVATOR', 'SEED_DRILL', 'COMBINE_HARVESTER', 'STRAW_REAPER', 'SMALL_TOOL', 'OPERATOR');

-- CreateEnum
CREATE TYPE "BookingType" AS ENUM ('DIRECT', 'INQUIRY', 'GROUP_CHILD', 'FOLLOW_UP');

-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('PENDING', 'WAITLISTED', 'CONFIRMED', 'IN_PROGRESS', 'RESCHEDULE_REQUIRED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "GroupBookingStatus" AS ENUM ('PENDING', 'PARTIALLY_CONFIRMED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AllocationResourceType" AS ENUM ('EQUIPMENT', 'OPERATOR');

-- CreateEnum
CREATE TYPE "AllocationType" AS ENUM ('BOOKING', 'TRAVEL_BUFFER', 'MAINTENANCE', 'BREAKDOWN', 'LEAVE');

-- CreateEnum
CREATE TYPE "resource_allocation_status" AS ENUM ('ACTIVE', 'RELEASED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "QueueStatus" AS ENUM ('QUEUED', 'WAITLISTED', 'PROMOTED', 'CONFIRMED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LeaveStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "WeatherImpactLevel" AS ENUM ('NONE', 'LOW', 'MODERATE', 'SEVERE');

-- CreateEnum
CREATE TYPE "RescheduleTrigger" AS ENUM ('MANUAL', 'WEATHER', 'BREAKDOWN', 'OPERATOR_LEAVE', 'QUEUE_PROMOTION');

-- CreateEnum
CREATE TYPE "LinkedBookingType" AS ENUM ('STRAW_REAPER_AFTER_HARVEST');

-- CreateEnum
CREATE TYPE "LinkedBookingStatus" AS ENUM ('PENDING_RATE', 'PENDING', 'WAITLISTED', 'CONFIRMED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "EquipmentStatus" AS ENUM ('AVAILABLE', 'IN_USE', 'MAINTENANCE', 'BREAKDOWN', 'RETIRED');

-- CreateTable
CREATE TABLE "villages" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "district" VARCHAR(120) NOT NULL,
    "tehsil" VARCHAR(120),
    "state" VARCHAR(80) NOT NULL DEFAULT 'Madhya Pradesh',
    "pincode" VARCHAR(12),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "villages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "unit_conversions" (
    "id" UUID NOT NULL,
    "district" VARCHAR(120) NOT NULL,
    "unit" "LandUnit" NOT NULL,
    "to_acre_factor" DECIMAL(10,6) NOT NULL,
    "label" VARCHAR(80),
    "notes" TEXT,
    "effective_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effective_to" TIMESTAMPTZ(6),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "unit_conversions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "farmers" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "full_name" VARCHAR(160) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "alternate_phone" VARCHAR(20),
    "village_id" UUID NOT NULL,
    "address" TEXT,
    "primary_crop" VARCHAR(100),
    "communication_preference" "CommunicationPreference" NOT NULL DEFAULT 'PHONE',
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "farmers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fields" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "farmer_id" UUID NOT NULL,
    "village_id" UUID NOT NULL,
    "original_area" DECIMAL(10,4) NOT NULL,
    "original_unit" "LandUnit" NOT NULL,
    "conversion_factor" DECIMAL(10,6) NOT NULL,
    "standardized_acres" DECIMAL(10,4) NOT NULL,
    "crop_type" VARCHAR(100),
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "access_instructions" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "fields_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "farmer_groups" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "village_id" UUID NOT NULL,
    "representative_id" UUID,
    "representative_name" VARCHAR(160) NOT NULL,
    "representative_phone" VARCHAR(20) NOT NULL,
    "sarpanch_contact" VARCHAR(160),
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "farmer_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "farmer_group_members" (
    "id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "farmer_id" UUID NOT NULL,
    "joined_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "farmer_group_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rental_services" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "billing_unit" "service_billing_unit" NOT NULL,
    "standard_rate" DECIMAL(12,2),
    "includes_operator" BOOLEAN NOT NULL DEFAULT true,
    "includes_fuel" BOOLEAN NOT NULL DEFAULT false,
    "default_deposit_amount" DECIMAL(12,2),
    "productivity_per_hour" DECIMAL(8,2),
    "default_setup_minutes" INTEGER NOT NULL DEFAULT 15,
    "is_rate_configured" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "rental_services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_resources" (
    "id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "resource_kind" "ResourceKind" NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "is_mandatory" BOOLEAN NOT NULL DEFAULT true,
    "compatibility_tag" VARCHAR(60),
    "notes" TEXT,

    CONSTRAINT "service_resources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "group_rates" (
    "id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "agreed_rate" DECIMAL(12,2) NOT NULL,
    "billing_unit" "service_billing_unit" NOT NULL,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "effective_to" TIMESTAMPTZ(6),
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "group_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inquiries" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "source" "InquirySource" NOT NULL,
    "status" "InquiryStatus" NOT NULL DEFAULT 'NEW',
    "phone" VARCHAR(20) NOT NULL,
    "caller_name" VARCHAR(160),
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "farmer_id" UUID,
    "village_id" UUID,
    "field_id" UUID,
    "farmer_group_id" UUID,
    "requested_service_id" UUID,
    "crop_type" VARCHAR(100),
    "preferred_date_start" TIMESTAMPTZ(6),
    "preferred_date_end" TIMESTAMPTZ(6),
    "estimated_quantity" DECIMAL(10,4),
    "voice_note_reference" TEXT,
    "notes" TEXT,
    "next_follow_up_at" TIMESTAMPTZ(6),
    "converted_booking_id" UUID,
    "converted_group_booking_id" UUID,
    "assigned_to_user_id" VARCHAR(100),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inquiries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inquiry_follow_ups" (
    "id" UUID NOT NULL,
    "inquiry_id" UUID NOT NULL,
    "note" TEXT NOT NULL,
    "outcome" VARCHAR(120),
    "contacted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "next_follow_up_at" TIMESTAMPTZ(6),
    "created_by_user_id" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inquiry_follow_ups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "group_bookings" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "farmer_group_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "status" "GroupBookingStatus" NOT NULL DEFAULT 'PENDING',
    "requested_window_start" TIMESTAMPTZ(6) NOT NULL,
    "requested_window_end" TIMESTAMPTZ(6) NOT NULL,
    "total_estimated_acres" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "original_request_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    "created_by_user_id" VARCHAR(100),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "group_bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bookings" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "booking_type" "BookingType" NOT NULL DEFAULT 'DIRECT',
    "status" "BookingStatus" NOT NULL DEFAULT 'PENDING',
    "farmer_id" UUID NOT NULL,
    "field_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "group_booking_id" UUID,
    "estimated_quantity" DECIMAL(10,4) NOT NULL,
    "estimated_duration_mins" INTEGER NOT NULL,
    "setup_minutes" INTEGER NOT NULL DEFAULT 15,
    "travel_before_minutes" INTEGER NOT NULL DEFAULT 0,
    "travel_after_minutes" INTEGER NOT NULL DEFAULT 0,
    "requested_start" TIMESTAMPTZ(6) NOT NULL,
    "requested_end" TIMESTAMPTZ(6) NOT NULL,
    "original_request_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actual_completed_at" TIMESTAMPTZ(6),
    "cancellation_reason" TEXT,
    "notes" TEXT,
    "idempotency_key" VARCHAR(120),
    "created_by_user_id" VARCHAR(100),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_rate_snapshots" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "billing_unit" "service_billing_unit" NOT NULL,
    "applied_rate" DECIMAL(12,2) NOT NULL,
    "rate_source" VARCHAR(40) NOT NULL,
    "group_rate_id" UUID,
    "includes_operator" BOOLEAN NOT NULL,
    "includes_fuel" BOOLEAN NOT NULL,
    "estimated_amount" DECIMAL(12,2) NOT NULL,
    "captured_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_rate_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operators" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "external_staff_id" VARCHAR(100) NOT NULL,
    "full_name" VARCHAR(160) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "home_village_id" UUID,
    "working_days" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[],
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "operators_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operator_skills" (
    "id" UUID NOT NULL,
    "operator_id" UUID NOT NULL,
    "resource_kind" "ResourceKind" NOT NULL,
    "proficiency_level" VARCHAR(40) NOT NULL DEFAULT 'QUALIFIED',
    "certified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operator_skills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operator_shifts" (
    "id" UUID NOT NULL,
    "operator_id" UUID NOT NULL,
    "shift_name" VARCHAR(60) NOT NULL,
    "day_of_week" INTEGER,
    "start_time" VARCHAR(5) NOT NULL,
    "end_time" VARCHAR(5) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operator_shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operator_leaves" (
    "id" UUID NOT NULL,
    "operator_id" UUID NOT NULL,
    "start_time" TIMESTAMPTZ(6) NOT NULL,
    "end_time" TIMESTAMPTZ(6) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "LeaveStatus" NOT NULL DEFAULT 'PENDING',
    "approved_by_user_id" VARCHAR(100),
    "approved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "operator_leaves_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resource_allocations" (
    "id" UUID NOT NULL,
    "resource_type" "AllocationResourceType" NOT NULL,
    "resource_id" UUID NOT NULL,
    "resource_label" VARCHAR(160),
    "resource_kind" "ResourceKind",
    "allocation_type" "AllocationType" NOT NULL DEFAULT 'BOOKING',
    "booking_id" UUID,
    "reference_id" VARCHAR(100),
    "start_time" TIMESTAMPTZ(6) NOT NULL,
    "end_time" TIMESTAMPTZ(6) NOT NULL,
    "status" "resource_allocation_status" NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "resource_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_queue" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "original_request_at" TIMESTAMPTZ(6) NOT NULL,
    "queue_position" INTEGER NOT NULL,
    "priority_score" INTEGER NOT NULL DEFAULT 0,
    "status" "QueueStatus" NOT NULL DEFAULT 'QUEUED',
    "waitlist_reason" TEXT,
    "priority_override_by" VARCHAR(100),
    "priority_override_at" TIMESTAMPTZ(6),
    "override_reason" TEXT,
    "alternative_slots" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "booking_queue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "village_travel_times" (
    "id" UUID NOT NULL,
    "origin_village_id" UUID NOT NULL,
    "destination_village_id" UUID NOT NULL,
    "duration_minutes" INTEGER NOT NULL,
    "distance_km" DECIMAL(8,2),
    "notes" TEXT,
    "is_confirmed" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "village_travel_times_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "weather_records" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "village_id" UUID NOT NULL,
    "recorded_date" TIMESTAMPTZ(6) NOT NULL,
    "rainfall_mm" DECIMAL(8,2) NOT NULL,
    "threshold_mm" DECIMAL(8,2) NOT NULL DEFAULT 100,
    "crop_type" VARCHAR(100),
    "condition" VARCHAR(80) NOT NULL,
    "impact_level" "WeatherImpactLevel" NOT NULL DEFAULT 'NONE',
    "affected_from" TIMESTAMPTZ(6),
    "affected_to" TIMESTAMPTZ(6),
    "notes" TEXT,
    "recorded_by_user_id" VARCHAR(100),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "weather_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reschedule_history" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "trigger" "RescheduleTrigger" NOT NULL,
    "previous_start" TIMESTAMPTZ(6) NOT NULL,
    "previous_end" TIMESTAMPTZ(6) NOT NULL,
    "new_start" TIMESTAMPTZ(6),
    "new_end" TIMESTAMPTZ(6),
    "preserved_priority" BOOLEAN NOT NULL DEFAULT true,
    "preserved_rate" BOOLEAN NOT NULL DEFAULT true,
    "reference_id" VARCHAR(100),
    "reason" TEXT NOT NULL,
    "performed_by_user_id" VARCHAR(100),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reschedule_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "linked_bookings" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "source_booking_id" UUID NOT NULL,
    "child_booking_id" UUID,
    "link_type" "LinkedBookingType" NOT NULL DEFAULT 'STRAW_REAPER_AFTER_HARVEST',
    "actual_harvested_acres" DECIMAL(10,4) NOT NULL,
    "status" "LinkedBookingStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "linked_bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ext_equipment_refs" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "resource_kind" "ResourceKind" NOT NULL,
    "compatibility_tag" VARCHAR(60),
    "home_village_id" UUID,
    "status" "EquipmentStatus" NOT NULL DEFAULT 'AVAILABLE',
    "engine_hours" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "source_owner" VARCHAR(40) NOT NULL DEFAULT 'ROHIT_DEV_ADAPTER',
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ext_equipment_refs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ext_breakdown_events" (
    "id" UUID NOT NULL,
    "equipment_id" UUID NOT NULL,
    "event_type" VARCHAR(30) NOT NULL,
    "severity" VARCHAR(30) NOT NULL DEFAULT 'HIGH',
    "description" TEXT NOT NULL,
    "reported_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "blocked_until" TIMESTAMPTZ(6) NOT NULL,
    "is_resolved" BOOLEAN NOT NULL DEFAULT false,
    "resolved_at" TIMESTAMPTZ(6),
    "source_owner" VARCHAR(40) NOT NULL DEFAULT 'ROHIT_DEV_ADAPTER',

    CONSTRAINT "ext_breakdown_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ext_job_handoffs" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "job_code" VARCHAR(32) NOT NULL,
    "farmer_id" UUID NOT NULL,
    "field_id" UUID NOT NULL,
    "operator_id" UUID,
    "assigned_equipment_ids" JSONB NOT NULL,
    "scheduled_start" TIMESTAMPTZ(6) NOT NULL,
    "scheduled_end" TIMESTAMPTZ(6) NOT NULL,
    "service_id" UUID NOT NULL,
    "estimated_quantity" DECIMAL(10,4) NOT NULL,
    "access_instructions" TEXT,
    "rate_snapshot" JSONB,
    "status" VARCHAR(40) NOT NULL DEFAULT 'ASSIGNED',
    "actual_acres" DECIMAL(10,4),
    "actual_hours" DECIMAL(8,2),
    "completion_event_id" VARCHAR(120),
    "completed_at" TIMESTAMPTZ(6),
    "interruption_reason" TEXT,
    "source_owner" VARCHAR(40) NOT NULL DEFAULT 'RITESH_DEV_ADAPTER',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ext_job_handoffs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "villages_code_key" ON "villages"("code");

-- CreateIndex
CREATE INDEX "villages_district_idx" ON "villages"("district");

-- CreateIndex
CREATE UNIQUE INDEX "villages_name_district_key" ON "villages"("name", "district");

-- CreateIndex
CREATE INDEX "unit_conversions_district_unit_is_active_idx" ON "unit_conversions"("district", "unit", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "unit_conversions_district_unit_effective_from_key" ON "unit_conversions"("district", "unit", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "farmers_code_key" ON "farmers"("code");

-- CreateIndex
CREATE UNIQUE INDEX "farmers_phone_key" ON "farmers"("phone");

-- CreateIndex
CREATE INDEX "farmers_village_id_idx" ON "farmers"("village_id");

-- CreateIndex
CREATE INDEX "farmers_full_name_idx" ON "farmers"("full_name");

-- CreateIndex
CREATE UNIQUE INDEX "fields_code_key" ON "fields"("code");

-- CreateIndex
CREATE INDEX "fields_farmer_id_idx" ON "fields"("farmer_id");

-- CreateIndex
CREATE INDEX "fields_village_id_idx" ON "fields"("village_id");

-- CreateIndex
CREATE UNIQUE INDEX "farmer_groups_code_key" ON "farmer_groups"("code");

-- CreateIndex
CREATE INDEX "farmer_groups_village_id_idx" ON "farmer_groups"("village_id");

-- CreateIndex
CREATE INDEX "farmer_group_members_farmer_id_idx" ON "farmer_group_members"("farmer_id");

-- CreateIndex
CREATE UNIQUE INDEX "farmer_group_members_group_id_farmer_id_key" ON "farmer_group_members"("group_id", "farmer_id");

-- CreateIndex
CREATE UNIQUE INDEX "rental_services_code_key" ON "rental_services"("code");

-- CreateIndex
CREATE UNIQUE INDEX "service_resources_service_id_resource_kind_key" ON "service_resources"("service_id", "resource_kind");

-- CreateIndex
CREATE INDEX "group_rates_group_id_service_id_is_active_idx" ON "group_rates"("group_id", "service_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "inquiries_code_key" ON "inquiries"("code");

-- CreateIndex
CREATE UNIQUE INDEX "inquiries_converted_booking_id_key" ON "inquiries"("converted_booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "inquiries_converted_group_booking_id_key" ON "inquiries"("converted_group_booking_id");

-- CreateIndex
CREATE INDEX "inquiries_status_received_at_idx" ON "inquiries"("status", "received_at");

-- CreateIndex
CREATE INDEX "inquiries_phone_idx" ON "inquiries"("phone");

-- CreateIndex
CREATE INDEX "inquiries_next_follow_up_at_idx" ON "inquiries"("next_follow_up_at");

-- CreateIndex
CREATE INDEX "inquiry_follow_ups_inquiry_id_contacted_at_idx" ON "inquiry_follow_ups"("inquiry_id", "contacted_at");

-- CreateIndex
CREATE UNIQUE INDEX "group_bookings_code_key" ON "group_bookings"("code");

-- CreateIndex
CREATE INDEX "group_bookings_farmer_group_id_status_idx" ON "group_bookings"("farmer_group_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_code_key" ON "bookings"("code");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_idempotency_key_key" ON "bookings"("idempotency_key");

-- CreateIndex
CREATE INDEX "bookings_status_requested_start_idx" ON "bookings"("status", "requested_start");

-- CreateIndex
CREATE INDEX "bookings_farmer_id_idx" ON "bookings"("farmer_id");

-- CreateIndex
CREATE INDEX "bookings_field_id_idx" ON "bookings"("field_id");

-- CreateIndex
CREATE INDEX "bookings_group_booking_id_idx" ON "bookings"("group_booking_id");

-- CreateIndex
CREATE INDEX "bookings_original_request_at_idx" ON "bookings"("original_request_at");

-- CreateIndex
CREATE UNIQUE INDEX "booking_rate_snapshots_booking_id_key" ON "booking_rate_snapshots"("booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "operators_code_key" ON "operators"("code");

-- CreateIndex
CREATE UNIQUE INDEX "operators_external_staff_id_key" ON "operators"("external_staff_id");

-- CreateIndex
CREATE INDEX "operators_is_active_idx" ON "operators"("is_active");

-- CreateIndex
CREATE UNIQUE INDEX "operator_skills_operator_id_resource_kind_key" ON "operator_skills"("operator_id", "resource_kind");

-- CreateIndex
CREATE INDEX "operator_shifts_operator_id_is_active_idx" ON "operator_shifts"("operator_id", "is_active");

-- CreateIndex
CREATE INDEX "operator_leaves_operator_id_status_start_time_end_time_idx" ON "operator_leaves"("operator_id", "status", "start_time", "end_time");

-- CreateIndex
CREATE INDEX "resource_allocations_resource_type_resource_id_status_start_idx" ON "resource_allocations"("resource_type", "resource_id", "status", "start_time", "end_time");

-- CreateIndex
CREATE INDEX "resource_allocations_booking_id_idx" ON "resource_allocations"("booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_queue_booking_id_key" ON "booking_queue"("booking_id");

-- CreateIndex
CREATE INDEX "booking_queue_status_priority_score_original_request_at_idx" ON "booking_queue"("status", "priority_score", "original_request_at");

-- CreateIndex
CREATE UNIQUE INDEX "village_travel_times_origin_village_id_destination_village__key" ON "village_travel_times"("origin_village_id", "destination_village_id");

-- CreateIndex
CREATE UNIQUE INDEX "weather_records_code_key" ON "weather_records"("code");

-- CreateIndex
CREATE INDEX "weather_records_village_id_recorded_date_idx" ON "weather_records"("village_id", "recorded_date");

-- CreateIndex
CREATE INDEX "reschedule_history_booking_id_created_at_idx" ON "reschedule_history"("booking_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "linked_bookings_code_key" ON "linked_bookings"("code");

-- CreateIndex
CREATE UNIQUE INDEX "linked_bookings_child_booking_id_key" ON "linked_bookings"("child_booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "linked_bookings_source_booking_id_link_type_key" ON "linked_bookings"("source_booking_id", "link_type");

-- CreateIndex
CREATE UNIQUE INDEX "ext_equipment_refs_code_key" ON "ext_equipment_refs"("code");

-- CreateIndex
CREATE INDEX "ext_equipment_refs_resource_kind_status_idx" ON "ext_equipment_refs"("resource_kind", "status");

-- CreateIndex
CREATE INDEX "ext_breakdown_events_equipment_id_is_resolved_idx" ON "ext_breakdown_events"("equipment_id", "is_resolved");

-- CreateIndex
CREATE UNIQUE INDEX "ext_job_handoffs_booking_id_key" ON "ext_job_handoffs"("booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "ext_job_handoffs_job_code_key" ON "ext_job_handoffs"("job_code");

-- CreateIndex
CREATE UNIQUE INDEX "ext_job_handoffs_completion_event_id_key" ON "ext_job_handoffs"("completion_event_id");

-- AddForeignKey
ALTER TABLE "farmers" ADD CONSTRAINT "farmers_village_id_fkey" FOREIGN KEY ("village_id") REFERENCES "villages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fields" ADD CONSTRAINT "fields_farmer_id_fkey" FOREIGN KEY ("farmer_id") REFERENCES "farmers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fields" ADD CONSTRAINT "fields_village_id_fkey" FOREIGN KEY ("village_id") REFERENCES "villages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "farmer_groups" ADD CONSTRAINT "farmer_groups_village_id_fkey" FOREIGN KEY ("village_id") REFERENCES "villages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "farmer_groups" ADD CONSTRAINT "farmer_groups_representative_id_fkey" FOREIGN KEY ("representative_id") REFERENCES "farmers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "farmer_group_members" ADD CONSTRAINT "farmer_group_members_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "farmer_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "farmer_group_members" ADD CONSTRAINT "farmer_group_members_farmer_id_fkey" FOREIGN KEY ("farmer_id") REFERENCES "farmers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_resources" ADD CONSTRAINT "service_resources_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "rental_services"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_rates" ADD CONSTRAINT "group_rates_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "farmer_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_rates" ADD CONSTRAINT "group_rates_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "rental_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_farmer_id_fkey" FOREIGN KEY ("farmer_id") REFERENCES "farmers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_village_id_fkey" FOREIGN KEY ("village_id") REFERENCES "villages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_field_id_fkey" FOREIGN KEY ("field_id") REFERENCES "fields"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_farmer_group_id_fkey" FOREIGN KEY ("farmer_group_id") REFERENCES "farmer_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_requested_service_id_fkey" FOREIGN KEY ("requested_service_id") REFERENCES "rental_services"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_converted_booking_id_fkey" FOREIGN KEY ("converted_booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_converted_group_booking_id_fkey" FOREIGN KEY ("converted_group_booking_id") REFERENCES "group_bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiry_follow_ups" ADD CONSTRAINT "inquiry_follow_ups_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "inquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_bookings" ADD CONSTRAINT "group_bookings_farmer_group_id_fkey" FOREIGN KEY ("farmer_group_id") REFERENCES "farmer_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_bookings" ADD CONSTRAINT "group_bookings_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "rental_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_farmer_id_fkey" FOREIGN KEY ("farmer_id") REFERENCES "farmers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_field_id_fkey" FOREIGN KEY ("field_id") REFERENCES "fields"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "rental_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_group_booking_id_fkey" FOREIGN KEY ("group_booking_id") REFERENCES "group_bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_rate_snapshots" ADD CONSTRAINT "booking_rate_snapshots_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_rate_snapshots" ADD CONSTRAINT "booking_rate_snapshots_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "rental_services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operator_skills" ADD CONSTRAINT "operator_skills_operator_id_fkey" FOREIGN KEY ("operator_id") REFERENCES "operators"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operator_shifts" ADD CONSTRAINT "operator_shifts_operator_id_fkey" FOREIGN KEY ("operator_id") REFERENCES "operators"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "operator_leaves" ADD CONSTRAINT "operator_leaves_operator_id_fkey" FOREIGN KEY ("operator_id") REFERENCES "operators"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "resource_allocations" ADD CONSTRAINT "resource_allocations_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_queue" ADD CONSTRAINT "booking_queue_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "village_travel_times" ADD CONSTRAINT "village_travel_times_origin_village_id_fkey" FOREIGN KEY ("origin_village_id") REFERENCES "villages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "village_travel_times" ADD CONSTRAINT "village_travel_times_destination_village_id_fkey" FOREIGN KEY ("destination_village_id") REFERENCES "villages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "weather_records" ADD CONSTRAINT "weather_records_village_id_fkey" FOREIGN KEY ("village_id") REFERENCES "villages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reschedule_history" ADD CONSTRAINT "reschedule_history_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "linked_bookings" ADD CONSTRAINT "linked_bookings_source_booking_id_fkey" FOREIGN KEY ("source_booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "linked_bookings" ADD CONSTRAINT "linked_bookings_child_booking_id_fkey" FOREIGN KEY ("child_booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ext_breakdown_events" ADD CONSTRAINT "ext_breakdown_events_equipment_id_fkey" FOREIGN KEY ("equipment_id") REFERENCES "ext_equipment_refs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ext_job_handoffs" ADD CONSTRAINT "ext_job_handoffs_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ============================================================================
-- CONCURRENCY & DATA INTEGRITY CONSTRAINTS (PostgreSQL authoritative layer)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "resource_allocations"
  ADD COLUMN IF NOT EXISTS "resource_lock_key" TEXT;

CREATE OR REPLACE FUNCTION set_resource_lock_key()
RETURNS TRIGGER AS $$
BEGIN
  NEW.resource_lock_key := NEW.resource_type::text || ':' || NEW.resource_id::text;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_set_resource_lock_key ON "resource_allocations";
CREATE TRIGGER trg_set_resource_lock_key
  BEFORE INSERT OR UPDATE OF resource_type, resource_id
  ON "resource_allocations"
  FOR EACH ROW
  EXECUTE FUNCTION set_resource_lock_key();

ALTER TABLE "resource_allocations"
  ADD CONSTRAINT "chk_allocation_valid_range"
  CHECK ("end_time" > "start_time");

ALTER TABLE "bookings"
  ADD CONSTRAINT "chk_booking_valid_range"
  CHECK ("requested_end" > "requested_start");

ALTER TABLE "operator_leaves"
  ADD CONSTRAINT "chk_leave_valid_range"
  CHECK ("end_time" > "start_time");

ALTER TABLE "resource_allocations"
  ADD CONSTRAINT "no_overlapping_active_allocations"
  EXCLUDE USING gist (
    "resource_lock_key" WITH =,
    tstzrange("start_time", "end_time", '[)') WITH &&
  )
  WHERE ("status" = 'ACTIVE');
