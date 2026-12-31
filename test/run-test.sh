#!/bin/bash
set -e -u -o pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$SCRIPT_DIR/.."
REDMINE_ADMIN_LOGIN="admin"
REDMINE_ADMIN_PASSWORD="adminadmin"

BIN="$REPO_ROOT/node_modules/.bin"

"$SCRIPT_DIR/check.sh"

OPENAPI_PATH="$SCRIPT_DIR/dist/openapi.strict.yaml"

# Setup below resets the admin password, enables the REST API and writes seed
# data, so this script only ever operates on a container it starts and destroys
# itself. There is deliberately no way to point it at an existing Redmine.
REDMINE_DIR="$SCRIPT_DIR/redmine"
export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-redmine-openapi-test-$$}"

cleanup() {
  echo "=== Cleaning up ==="
  docker compose -f "$REDMINE_DIR/docker-compose.yaml" down -v
}
trap cleanup EXIT

echo "=== Starting Redmine ==="
docker compose -f "$REDMINE_DIR/docker-compose.yaml" up -d

REDMINE_PORT=$(docker compose -f "$REDMINE_DIR/docker-compose.yaml" port redmine 3000 | cut -d: -f2)
if [ -z "$REDMINE_PORT" ]; then
  echo "  Could not read the published port of the redmine service"
  exit 1
fi
REDMINE_URL="http://localhost:$REDMINE_PORT"
REDMINE_CONTAINER=$(docker compose -f "$REDMINE_DIR/docker-compose.yaml" ps -q redmine)
if [ -z "$REDMINE_CONTAINER" ]; then
  echo "  Could not read the id of the redmine container"
  exit 1
fi

echo "  Redmine URL: $REDMINE_URL"

echo "=== Waiting for Redmine to be ready ==="
WAIT_TIMEOUT=300
WAITED=0
until curl -s "$REDMINE_URL" > /dev/null 2>&1; do
  if [ "$WAITED" -ge "$WAIT_TIMEOUT" ]; then
    echo "  Redmine did not answer at $REDMINE_URL within ${WAIT_TIMEOUT}s"
    docker compose -f "$REDMINE_DIR/docker-compose.yaml" logs --tail 50 redmine || true
    exit 1
  fi
  echo "  Waiting... (${WAITED}s)"
  sleep 2
  WAITED=$((WAITED + 2))
done
echo "  Redmine is up!"

echo "=== Checking API routes ==="
# `|| true` lets the checks below report version-detection failures.
PINNED_VERSION=$( (grep -oE 'redmine:[0-9][0-9.]*' "$SCRIPT_DIR/redmine/docker-compose.yaml" | head -1 | cut -d: -f2) || true)
ROUTES_PATH="$SCRIPT_DIR/dist/redmine-routes.json"
docker exec -i "$REDMINE_CONTAINER" rails runner - < "$REDMINE_DIR/list-routes.rb" > "$ROUTES_PATH"
ACTUAL_VERSION=$(node -p 'require(process.argv[1]).version ?? ""' "$ROUTES_PATH")
echo "  Redmine version: $ACTUAL_VERSION"
if [ -z "$ACTUAL_VERSION" ]; then
  echo "  Could not read the Redmine version from the running container"
  exit 1
fi
if [ -n "${REDMINE_IMAGE:-}" ]; then
  echo "  (image overridden via REDMINE_IMAGE=$REDMINE_IMAGE; skipping strict version match)"
elif [ "$ACTUAL_VERSION" != "$PINNED_VERSION" ]; then
  echo "  Running Redmine ($ACTUAL_VERSION) does not match the pinned version ($PINNED_VERSION)"
  exit 1
fi

node "$SCRIPT_DIR/check-api-routes.mjs" "$OPENAPI_PATH" "$ROUTES_PATH"

echo "=== Setting up Redmine ==="
docker exec -i "$REDMINE_CONTAINER" rails runner - <<RUBY
  admin = User.find_by(login: '$REDMINE_ADMIN_LOGIN')
  admin.password = '$REDMINE_ADMIN_PASSWORD'
  admin.password_confirmation = '$REDMINE_ADMIN_PASSWORD'
  admin.must_change_passwd = false
  admin.save!

  Setting.rest_api_enabled = '1'
  Setting.sequential_project_identifiers = '1'

  if IssueStatus.count == 0
    IssueStatus.create!(name: 'New')
  end
  if IssuePriority.count == 0
    IssuePriority.create!(name: 'Normal', is_default: true)
  end
  if Tracker.count == 0
    Tracker.create!(name: 'Bug', default_status: IssueStatus.first)
  end
  if TimeEntryActivity.count == 0
    TimeEntryActivity.create!(name: 'Development', is_default: true)
  end
  if DocumentCategory.count == 0
    DocumentCategory.create!(name: 'Documentation')
  end
  [IssueQuery, TimeEntryQuery, ProjectQuery, UserQuery, ProjectAdminQuery].each do |klass|
    name = klass == IssueQuery ? 'Seed Query' : "Seed #{klass.name}"
    klass.find_or_create_by!(name: name) do |query|
      query.user = admin
      query.visibility = Query::VISIBILITY_PUBLIC
    end
  end
  if Role.givable.count == 0
    Role.create!(name: 'Manager', permissions: Redmine::AccessControl.permissions.map(&:name))
    Role.create!(name: 'Developer', permissions: [:add_issues, :edit_issues, :view_issues, :manage_issue_relations, :add_issue_notes])
  end
  {
    'API visibility viewer' => [:view_issues],
    'API note author' => [:view_issues, :add_issue_notes, :edit_own_issue_notes],
    'API project editor' => [:edit_project, :add_project, :add_subprojects],
    'API membership manager' => [:edit_project, :manage_members],
    'API wiki editor' => [:view_wiki_pages, :edit_wiki_pages]
  }.each do |name, permissions|
    role = Role.find_or_initialize_by(name: name)
    role.permissions = permissions
    role.issues_visibility = 'default'
    role.users_visibility = 'all'
    role.save!
  end
  Setting.new_project_user_role_id = Role.find_by!(name: 'API project editor').id.to_s

  # Two-factor authentication cannot be enabled through the REST API.
  User.find_or_create_by!(login: 'api-twofa-fixture') do |user|
    user.firstname = 'API'
    user.lastname = 'Two-factor fixture'
    user.mail = 'api-twofa-fixture@example.com'
    user.password = '$REDMINE_ADMIN_PASSWORD'
    user.password_confirmation = '$REDMINE_ADMIN_PASSWORD'
    user.must_change_passwd = false
    user.twofa_totp_key = ROTP::Base32.random
    user.twofa_scheme = 'totp'
  end

  # Expose auth_source metadata without authenticating against LDAP.
  ldap = AuthSourceLdap.find_or_create_by!(name: 'API test LDAP') do |source|
    source.host = 'ldap.invalid'
    source.port = 389
    source.attr_login = 'uid'
  end
  User.find_or_create_by!(login: 'api-ldap-fixture') do |user|
    user.firstname = 'API'
    user.lastname = 'LDAP fixture'
    user.mail = 'api-ldap-fixture@example.com'
    user.auth_source = ldap
    user.status = User::STATUS_ACTIVE
    user.admin = false
  end

  # Enabled for every tracker so the tests need not assume a particular id.
  tracker_ids = Tracker.ids
  unless IssueCustomField.find_by(name: 'CF String')
    IssueCustomField.create!(name: 'CF String', field_format: 'string', is_for_all: true, tracker_ids: tracker_ids)
    IssueCustomField.create!(name: 'CF Text', field_format: 'text', is_for_all: true, tracker_ids: tracker_ids)
    IssueCustomField.create!(name: 'CF Int', field_format: 'int', is_for_all: true, tracker_ids: tracker_ids)
    IssueCustomField.create!(name: 'CF Float', field_format: 'float', is_for_all: true, tracker_ids: tracker_ids)
    IssueCustomField.create!(name: 'CF Date', field_format: 'date', is_for_all: true, tracker_ids: tracker_ids)
    IssueCustomField.create!(name: 'CF Bool', field_format: 'bool', is_for_all: true, tracker_ids: tracker_ids)
    IssueCustomField.create!(name: 'CF Link', field_format: 'link', is_for_all: true, tracker_ids: tracker_ids)
    IssueCustomField.create!(name: 'CF List', field_format: 'list', is_for_all: true, tracker_ids: tracker_ids,
      possible_values: ['Alpha', 'Bravo', 'Charlie'])
    IssueCustomField.create!(name: 'CF List Multi', field_format: 'list', multiple: true, is_for_all: true, tracker_ids: tracker_ids,
      possible_values: ['Red', 'Green', 'Blue'])
    IssueCustomField.create!(name: 'CF User', field_format: 'user', is_for_all: true, tracker_ids: tracker_ids)
    IssueCustomField.create!(name: 'CF Version', field_format: 'version', is_for_all: true, tracker_ids: tracker_ids)
    ProjectCustomField.create!(name: 'CF Project String', field_format: 'string', is_for_all: true)
    TimeEntryCustomField.create!(name: 'CF TimeEntry String', field_format: 'string', is_for_all: true)
    puts 'Custom fields created!'
  end
  IssueCustomField.find_or_create_by!(name: 'CF Attachment') do |field|
    field.field_format = 'attachment'
    field.is_for_all = true
    field.visible = true
    field.tracker_ids = tracker_ids
  end
  IssueCustomField.find_or_create_by!(name: 'CF Scoped Issue') do |field|
    field.field_format = 'string'
    field.is_for_all = false
    field.tracker_ids = tracker_ids
  end
  [IssueCustomField, ProjectCustomField, TimeEntryCustomField].each do |klass|
    klass.where(field_format: 'string').each { |field| field.update!(is_filter: true) }
  end
  UserCustomField.find_or_create_by!(name: 'CF User String') do |field|
    field.field_format = 'string'
    field.is_filter = true
    field.visible = true
  end
  unless IssueCustomField.find_by(name: 'CF Date Offset')
    IssueCustomField.create!(name: 'CF Date Offset', field_format: 'date', is_for_all: true, tracker_ids: tracker_ids,
      default_value_mode: 'date_offset', default_value: '5')
    puts 'Date offset custom field created!'
  end

  # News comments have no API creation endpoint.
  news_project = Project.find_by(identifier: 'news-comment-fixture') ||
                 Project.create!(name: 'News Comment Fixture', identifier: 'news-comment-fixture')
  news_project.enable_module!('news')
  news = news_project.news.find_or_create_by!(title: 'News with a comment') do |entry|
    entry.author = admin
    entry.description = 'News comment response fixture'
  end
  news.comments.find_or_create_by!(author: admin, content: 'API comment fixture')

  source_wiki, destination_wiki = %w[wiki-move-source wiki-move-target].map do |identifier|
    project = Project.find_or_create_by!(identifier: identifier) { |entry| entry.name = identifier }
    project.enable_module!('wiki')
    project.reload.wiki
  end
  moved_page = destination_wiki.pages.find_by(title: 'MovedPage') ||
               source_wiki.pages.find_or_create_by!(title: 'MovedPage')
  content = moved_page.content || moved_page.build_content(author: admin)
  content.update!(text: 'Original wiki content')
  moved_page.update!(wiki: destination_wiki) if moved_page.wiki_id != destination_wiki.id

  # The API sets updated_on automatically; fixed timestamps avoid clock-dependent boundary tests.
  timestamp_project = Project.find_by(identifier: 'timestamp-filter-fixture') ||
                      Project.create!(name: 'Timestamp Filter Fixture', identifier: 'timestamp-filter-fixture')
  timestamp_project.trackers = Tracker.all
  [[-1, 'before'], [-0.5, 'overlap'], [0, 'lower'], [1, 'upper'], [2, 'after']].each do |offset, subject|
    issue = timestamp_project.issues.find_or_create_by!(subject: subject) do |entry|
      entry.author = admin
      entry.tracker = Tracker.first
    end
    Issue.where(id: issue.id).update_all(updated_on: Time.utc(2024, 1, 1, 8, 0, 0) + offset)
  end

  User.current = admin
  filter_tracker = Tracker.first!
  filter_activity = TimeEntryActivity.where(active: true, project_id: nil).first!
  filter_projects = %w[member bookmark].map do |kind|
    identifier = "project-filter-#{kind}"
    project = Project.find_or_create_by!(identifier: identifier) { |entry| entry.name = identifier }
    project.trackers = [filter_tracker]
    project.enable_module!('issue_tracking')
    project.enable_module!('time_tracking')
    issue = project.issues.find_or_create_by!(subject: identifier) do |entry|
      entry.tracker = filter_tracker
      entry.author = admin
    end
    activity = filter_activity
    if kind == 'member'
      activity = TimeEntryActivity.find_or_create_by!(project: project, parent_id: filter_activity.id) do |override|
        override.name = filter_activity.name
        override.active = true
      end
    end
    entry = project.time_entries.find_or_initialize_by(comments: identifier)
    entry.update!(issue: issue, user: admin, activity: activity, hours: 1, spent_on: Date.new(2024, 1, 1))
    project
  end
  member_project, bookmarked_project = filter_projects
  Member.find_or_create_by!(project: member_project, user: admin) do |member|
    member.roles = [Role.givable.first!]
  end
  admin.pref[:bookmarked_project_ids] = (admin.bookmarked_project_ids | [bookmarked_project.id]).join(',')
  admin.pref.save!
  closed_status = IssueStatus.find_by(is_closed: true) || IssueStatus.create!(name: 'Closed filter fixture', is_closed: true)
  member_project.issues.find_or_create_by!(subject: 'project-filter-member-closed') do |entry|
    entry.tracker = filter_tracker
    entry.author = admin
    entry.status = closed_status
  end

  puts 'Setup completed!'
RUBY

echo "=== Checking webhook payloads ==="
docker exec -i "$REDMINE_CONTAINER" rails runner - < "$REDMINE_DIR/webhook-payloads.rb" |
  node "$SCRIPT_DIR/check-webhook-payloads.mjs" "$OPENAPI_PATH"

# Callers that set COMPOSE_PROJECT_NAME may reuse a container from an interrupted run.
echo "=== Setting up Git repository ==="
docker exec -i "$REDMINE_CONTAINER" bash -seu -o pipefail <<'BASH'
  if ! command -v git > /dev/null 2>&1; then
    apt-get update -qq
    apt-get install -y -qq git > /dev/null 2>&1
  fi
  if [ ! -d /tmp/test-repo.git ]; then
    fixture_dir=$(mktemp -d)
    git init --quiet --initial-branch=main --object-format=sha1 "$fixture_dir"
    printf 'API test fixture\n' > "$fixture_dir/fixture.txt"
    git -C "$fixture_dir" add fixture.txt
    GIT_AUTHOR_DATE='2024-01-01T00:00:00Z' \
    GIT_COMMITTER_DATE='2024-01-01T00:00:00Z' \
      git -C "$fixture_dir" -c user.name='API Test' -c user.email='api-test@example.com' \
        commit --quiet -m 'API test fixture'
    git clone --bare --quiet "$fixture_dir" /tmp/test-repo.git
  fi
BASH

echo "=== Importing repository changesets ==="
REPO_REVISION=$(docker exec -i "$REDMINE_CONTAINER" rails runner - <<'RUBY' | tr -d '\r' | tail -1
  project = Project.find_by(identifier: 'repo-test') ||
            Project.create!(name: 'Repository Test', identifier: 'repo-test')
  project.enable_module!('repository')
  project.trackers = Tracker.all
  repo = project.repository ||
         Repository::Git.create!(
           project: project,
           url: '/tmp/test-repo.git',
           identifier: 'test-repo',
           is_default: true
         )
  repo.fetch_changesets
  changeset = repo.changesets.first
  raise 'no changesets were fetched from the test repository' if changeset.nil?
  puts changeset.revision
RUBY
)
echo "  Revision: $REPO_REVISION"
if [ -z "$REPO_REVISION" ]; then
  echo "  Could not determine a changeset revision for the repository fixture"
  exit 1
fi

OBSERVED_LOG="$SCRIPT_DIR/dist/observed.txt"
: > "$OBSERVED_LOG"

echo "=== Running tests ==="
REDMINE_URL="$REDMINE_URL" \
REDMINE_ADMIN_LOGIN="$REDMINE_ADMIN_LOGIN" \
REDMINE_ADMIN_PASSWORD="$REDMINE_ADMIN_PASSWORD" \
OPENAPI_PATH="$OPENAPI_PATH" \
REPO_REVISION="$REPO_REVISION" \
OBSERVED_LOG="$OBSERVED_LOG" \
"$BIN/tsx" --test --test-concurrency=1 "$SCRIPT_DIR/src/"*.test.ts

echo "=== Checking API coverage ==="
node "$SCRIPT_DIR/check-api-coverage.mjs" "$OPENAPI_PATH" "$OBSERVED_LOG"

echo "=== Done ==="
