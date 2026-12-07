# frozen_string_literal: true

require 'json'

payloads = []
ApplicationRecord.transaction do
  owner = User.find_by!(login: 'admin')
  User.current = owner
  tracker = Tracker.first!
  project = Project.create!(name: 'Webhook payload fixture', identifier: 'webhook-payload-fixture', trackers: [tracker])
  issue = project.issues.create!(tracker: tracker, author: owner, subject: 'Webhook issue')
  wiki = project.wiki || project.create_wiki!(start_page: 'Wiki')
  page = wiki.pages.new(title: 'Webhook example')
  page.content = WikiContent.new(author: owner, text: 'Webhook wiki content')
  page.save!

  resources = [
    issue,
    project.news.create!(author: owner, title: 'Webhook news', description: 'Webhook news content'),
    project.time_entries.create!(
      issue: issue, user: owner, activity: TimeEntryActivity.where(active: true, project_id: nil).first!,
      hours: 1.5, spent_on: Date.current
    ),
    project.versions.create!(name: 'Webhook version'),
    page,
  ]
  hook = Webhook.new(user: owner)
  resources.each do |resource|
    %w(created updated).each do |action|
      payloads << hook.payload(resource.event_name(action), resource)
    end
  end

  issue.reload
  issue.init_journal(owner, 'Webhook update note')
  issue.update!(subject: 'Updated webhook issue')
  payloads << hook.payload('issue.updated', issue)

  resources.reverse_each do |resource|
    resource.reload.destroy!
    payloads << hook.payload(resource.event_name('deleted'), resource)
  end
  raise ActiveRecord::Rollback
end

events = WebhookPayload.events.flat_map do |resource, actions|
  actions.map { |action| "#{resource}.#{action}" }
end
puts JSON.generate(events: events, payloads: payloads)
