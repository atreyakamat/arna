# Project Overview

## Purpose

Build a simple employee attendance, daily reporting, task management,
and performance-tracking system for a small team.

The first release focuses only on: 1. Employee Attendance & Reporting 2.
Task Management & Employee Performance

The system must be mobile-friendly for employees and easy for management
to use.

## User Roles

### Admin

-   Has overall system-level access.
-   Sets up and oversees the system.

### Super User

-   Main operational manager.
-   Manages employees, schedules, workplaces, tasks, approvals,
    exceptions, and reports.
-   Has a management dashboard with operational capabilities similar to
    Admin.

### Employee

-   Uses the mobile app.
-   Checks in and checks out.
-   Completes daily checklist items.
-   Views and updates assigned tasks.
-   Submits daily work reports.

The initial team is expected to have approximately 4--5 employees. The
system should support adding more employees.

## 1. Employee Attendance & Reporting

### Check-in and Check-out

-   Employees check in and check out through the mobile app.
-   Record employee, date, timestamp, assigned workplace, GPS reading,
    and location-verification result.
-   Default workplace geofence radius: 200 metres.
-   Admin/Super User can configure the geofence radius and workplace
    locations.
-   GPS accuracy depends on device, permissions, and connectivity. GPS
    is not absolute proof of physical presence. Flag uncertain or
    suspicious readings where appropriate.

### Employee Schedules

-   Management configures each employee's shift hours, weekly offs,
    holidays, and date-specific schedule changes.
-   Attendance is evaluated against the employee's assigned schedule.

### Daily Work Report

-   Employees submit a daily report describing work completed.
-   Exact report fields need confirmation.
-   Management can view reports centrally.

### Exception Checkout

-   Normal checkout is blocked if required daily checklist items are
    incomplete or a task explicitly due that day remains incomplete.
-   Show the employee the outstanding items.
-   Provide an Exception Checkout option. The employee must enter a
    reason.
-   Record employee, incomplete items, reason, checkout time, and
    GPS-verification result.
-   Flag exception checkouts for Admin/Super User review.
-   Never silently mark incomplete work as complete.

## 2. Task Management & Employee Performance

### Daily Checklist

-   Each employee has six recurring daily checklist items.
-   Management defines the items and any target times.
-   Employees mark items complete. Store each completion timestamp.
-   These six required items are part of normal checkout requirements.

### Recurring Tasks

-   Management defines task frequency, assignees, instructions, and
    target/due times.
-   The system creates a task instance for each scheduled occurrence.
-   Employees can view and update assigned tasks.
-   Keep a record of status and completion.

### One-time Tasks

-   Management creates one-time tasks as tickets.
-   A ticket can include title, description, assigned employee,
    priority, instructions, and optional deadline.
-   Record assignment time, status changes, remarks, and completion
    time.
-   Support follow-up tasks linked to the original task where required.

### Carry-forward Rule --- Important

-   A one-time task without a same-day deadline stays open until
    completed or closed/updated by management.
-   It remains visible in the employee's Open Tasks list on subsequent
    working days.
-   Do not delete it, reset it, or automatically mark it complete
    overnight.
-   An open task without a same-day deadline does not block normal
    checkout.
-   A one-time task with an explicit same-day deadline is highlighted as
    **Due Today** and included in checkout review.
-   If a same-day task is incomplete, normal checkout is blocked and the
    employee must use Exception Checkout with a reason.

### Proposed Task Statuses

-   Open
-   In Progress
-   Submitted for Approval
-   Completed
-   Rejected / Changes Requested
-   Closed by Management

Use approval-related statuses only when the task or submission requires
approval.

## Approvals

-   Management can designate specific employee submissions or
    requirements as requiring approval.
-   Items requiring approval are routed to the Super User.
-   The Super User can approve, reject, or request changes, with
    comments.
-   Record submission, routing, review, and decision timestamps, status,
    and comments.
-   Approval categories and any alternate approvers need confirmation.

## Management Dashboard

Admin and Super User need a central dashboard to: - View employee
attendance and attendance history. - Review GPS/location-verification
outcomes. - View daily employee work reports. - Manage employees,
schedules, and workplaces. - Create and assign recurring and one-time
tasks. - Track task progress, deadlines, pending work, and completion. -
Review exception checkouts. - Review and action approval requests. -
View monthly employee-wise task reports.

## Monthly Employee Reports

Provide an employee-wise monthly summary showing: - Tasks assigned. -
Tasks completed on or before the deadline. - Delayed tasks. -
Pending/open tasks.

These reports are operational summaries, not automatic employee ratings,
salary calculations, or payroll decisions.

The exact counting rules for recurring tasks, tasks without deadlines,
management-closed tasks, and tasks carried across months need
confirmation before reporting logic is finalised.

## Notifications

Provide relevant in-app or push notifications for task assignments,
reminders, status changes, and approval/review outcomes, subject to
platform configuration and device permissions.

## Suggested Technology

Proposed implementation: - Employee mobile app: React Native for iOS and
Android. - Management dashboard: React.js web application. -
Backend/services: Firebase Authentication, Cloud Firestore, Firebase
Storage if attachments are included, Cloud Functions, and Firebase Cloud
Messaging.

An equivalent architecture may be used if it preserves the agreed
functionality and security requirements.

Enforce role permissions and business rules on the backend/security
layer. Do not rely only on hiding buttons or screens in the UI.

## Not Included in the First Release

-   Voice-based task creation or AI task extraction.
-   Automatic task creation from speech.
-   Offline attendance or background location tracking.
-   Features outside the two agreed core areas unless separately
    approved.
-   App Store / Google Play publication fees or third-party service
    charges unless separately agreed.

Voice-based task creation may be considered later. It is not part of the
first release.

## Information Needed from Management

Obtain and confirm: - Employee names and contact/login details. -
Workplace names, addresses, GPS coordinates, and geofence
requirements. - Employee shifts, weekly offs, and holidays. - The exact
six daily checklist items for each employee (or confirmation that they
are shared). - Recurring task definitions, frequencies, assignees, and
target times. - Approval categories and authorised approvers. - Required
daily work-report fields. - Notification preferences and required
account/platform access.

Do not invent missing business rules or employee data. Mark unclear
items as **Needs confirmation** and ask management.

## Proposed Implementation Milestones

-   **18 December 2026:** Initial visual prototype with screens,
    navigation, and workflow demonstration.
-   **21 December 2026:** Prototype review, feedback, and scope
    approval.
-   **12 January 2027:** Core attendance, schedules, checklist, task,
    and daily-report functionality completed.
-   **15 January 2027:** Management dashboard, approvals, exception
    review, and monthly reports completed.
-   **20 January 2027:** Testing, corrections, and end-to-end workflow
    verification.
-   **22 January 2027:** Target deployment for daily use.

These are proposed targets, not guaranteed dates. They depend on timely
feedback, required information and access, and no major scope changes.

## Instructions for the AI Development Assistant

1.  Treat this file as the current high-level product brief for the
    first release.
2.  Build only the features described here. Do not expand scope without
    approval.
3.  Prioritise correct workflows and business rules over decorative UI.
4.  Keep the employee experience mobile-first and simple.
5.  Keep the management dashboard clear and efficient.
6.  Enforce permissions and business rules securely on the backend.
7.  Preserve timestamps and an audit trail for attendance, task updates,
    approvals, and exceptions.
8.  Never silently complete, delete, or reset unfinished tasks.
9.  Do not invent unspecified rules. List assumptions and ask for
    confirmation.
10. Before implementing a major workflow, briefly explain the proposed
    behaviour and identify unresolved decisions.
11. Test complete employee and management workflows, including missed
    check-ins, GPS verification failures, overdue tasks, carry-forward
    tasks, incomplete checklists, exception checkout, and approval
    rejection.
12. Keep voice/AI task creation out of the first release unless
    explicitly approved later.

**Product principle:** Make it easy for employees to record their work
and for management to accurately see attendance, outstanding tasks,
completed work, and exceptions.
