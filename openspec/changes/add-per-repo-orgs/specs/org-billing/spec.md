# Spec Delta

## Purpose

Keeps balance, usage, spending cap, and local spend figures tied to the organization that pays for the current repository's requests.

## ADDED Requirements

### Requirement: Billing commands follow the active organization
`/neon-balance`, `/neon-usage`, and `/neon-spending-limit` SHALL use the active organization's ID and management key, and SHALL name that organization in their output.

#### Scenario: Balance in a linked repository
- **WHEN** the user runs `/neon-balance` in a repository linked to kaneo
- **THEN** the balance, cap, and local spend shown belong to kaneo

#### Scenario: No management key for the linked organization
- **WHEN** the linked organization has no saved management key, even if `NEON_API_KEY` or a default key is set
- **THEN** the command says billing is unavailable for that organization and sends no management request

#### Scenario: Change a spending cap
- **WHEN** the user sets or clears the spending limit in a linked repository
- **THEN** the change applies only to the linked organization

### Requirement: Count local spend per organization
The system SHALL count each recorded Neon cost toward the organization that was active when the cost was recorded. Costs recorded before a repository was linked SHALL stay with the default login.

#### Scenario: Two organizations
- **WHEN** sessions on this machine have used both kaneo and the default login
- **THEN** each organization's local spend excludes the other's costs

#### Scenario: Link during a session
- **WHEN** a repository is linked partway through a session
- **THEN** earlier costs stay with the default login and later costs count toward the linked organization

#### Scenario: Deleted worktree
- **WHEN** a linked repository's worktree is deleted after a session ran in it
- **THEN** that session's costs still count toward the linked organization

### Requirement: Alerts and blocking follow the active organization
Cap alerts, the footer percentage, and `/neon-cap-block` SHALL compare the active organization's local spend with its own cap and balance. The on or off setting SHALL apply to all organizations.

#### Scenario: Default login is over its cap
- **WHEN** default spend exceeds the default cap and a session runs in a repository linked to kaneo, which is under its cap
- **THEN** the system shows no default cap alert and does not block the turn

#### Scenario: Linked organization is below the minimum balance
- **WHEN** blocking is on and kaneo's balance is below $2
- **THEN** Neon model and tool requests are refused before they are sent in the linked repository, and stay available where the default login has enough balance
