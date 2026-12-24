# Spec Delta

## Purpose

Lets a user save more than one Neon organization and choose, per repository, which organization's gateway credentials and credits pi uses.

## ADDED Requirements

### Requirement: Save an organization
The system SHALL let the user save a named organization with a gateway token, a gateway URL, and an optional management key. Names SHALL contain only lowercase letters, digits, and hyphens, and `default` SHALL be reserved.

#### Scenario: Save with a management key
- **WHEN** the user runs `/neon-org add kaneo` and enters a token, a URL, and a management key
- **THEN** the system lists the organizations that key can access, saves the one the user picks, and confirms without showing any secret

#### Scenario: Save without a management key
- **WHEN** the user leaves the management key blank
- **THEN** the system saves the organization and says that billing commands will be unavailable for it

#### Scenario: Invalid input
- **WHEN** the name, token, URL, or management key is invalid, or the user cancels a prompt
- **THEN** the system saves nothing and explains why

#### Scenario: Name already exists
- **WHEN** the user adds a name that is already saved
- **THEN** the system asks for confirmation before replacing its credentials and keeps its linked repositories

#### Scenario: Update one credential
- **WHEN** the user leaves a field blank while updating a saved organization
- **THEN** the system keeps that field's saved value

### Requirement: Protect saved credentials
The system SHALL store organization credentials in the user's pi agent directory with owner-only file permissions. It SHALL NOT write credentials or links into a repository, and SHALL NOT show credentials in output.

#### Scenario: File permissions
- **WHEN** the system saves an organization
- **THEN** only the file's owner can read or write the file

#### Scenario: Repository contents cannot choose an organization
- **WHEN** a repository contains files that name an organization
- **THEN** the system ignores them and uses only links the user created

### Requirement: Link a repository
The system SHALL let the user link the current git repository, or the current folder when it is outside git, to a saved organization. A new link SHALL replace that location's previous link and apply from the next prompt.

#### Scenario: Link the current repository
- **WHEN** the user runs `/neon-org link kaneo` in any folder of a repository
- **THEN** the whole repository uses the kaneo organization from the next prompt, without `/reload`

#### Scenario: Unknown organization
- **WHEN** the user links a name that is not saved
- **THEN** the system creates no link and lists the saved names

#### Scenario: Unlink
- **WHEN** the user runs `/neon-org unlink` in a linked repository
- **THEN** the repository uses the default login from the next prompt

### Requirement: Match repositories
The system SHALL apply a repository's link to its subfolders and its registered git worktrees. A separate clone, submodule, or nested repository SHALL need its own link.

#### Scenario: Worktree outside the repository folder
- **WHEN** pi runs in a worktree of the linked repository under `/tmp`
- **THEN** the linked organization is active

#### Scenario: Unregistered worktree claim
- **WHEN** a folder's git metadata points at the linked repository but that repository has no matching worktree
- **THEN** the link does not apply

#### Scenario: Other folders
- **WHEN** pi runs outside every linked location
- **THEN** the default login is active

### Requirement: Use one organization's credentials per request
In a linked repository, the system SHALL send only the linked organization's token to only that organization's gateway URL, for every Neon provider, tool, and live model lookup.

#### Scenario: Model request
- **WHEN** a model request runs in a linked repository
- **THEN** its URL and all authentication headers belong to the linked organization, even when default credentials exist in the environment or `auth.json`

#### Scenario: Tool request
- **WHEN** `neon_decide`, `neon_embed`, or `neon_search` runs in a linked repository
- **THEN** it uses the linked organization's token and URL

#### Scenario: Default login
- **WHEN** no link applies
- **THEN** requests use the same credentials and precedence as before this change

### Requirement: Never fall back to another organization
The system SHALL NOT retry or send a linked repository's request with the default login. When the linked organization cannot be used, the request SHALL fail with an error that names the organization.

#### Scenario: Gateway rejects the request
- **WHEN** the gateway returns 401, 403, or 429 for the linked organization
- **THEN** the user sees that error with the organization's name, and no request goes to the default login

#### Scenario: Organization file is unreadable
- **WHEN** the organization file exists but cannot be read or parsed
- **THEN** Neon requests fail with an error that names the file, because the system cannot tell whether the repository is linked

### Requirement: Show the active organization
The system SHALL show the linked organization's name in the footer, and `/neon-org` SHALL show the active organization, why it is active, and all saved organizations and links.

#### Scenario: Linked repository
- **WHEN** a session starts in a repository linked to kaneo
- **THEN** the footer shows `neon: kaneo`

#### Scenario: Default login
- **WHEN** no link applies
- **THEN** the footer shows no organization and `/neon-org` reports the default login

### Requirement: Remove an organization
The system SHALL ask for confirmation before removing an organization, list its linked repositories, and state that they will use the default login afterward.

#### Scenario: Confirm removal
- **WHEN** the user confirms `/neon-org remove kaneo`
- **THEN** the system deletes the organization's credentials and links and leaves the default login unchanged

#### Scenario: Decline removal
- **WHEN** the user declines
- **THEN** the system changes nothing
