require 'json'

api_actions = {}
routes = Rails.application.routes.routes.filter_map do |route|
  controller = route.defaults[:controller].to_s
  action = route.defaults[:action].to_s
  next if controller.empty? || action.empty?

  actions = api_actions.fetch(controller) do
    klass = "#{controller.camelize}Controller".safe_constantize
    api_actions[controller] = klass.respond_to?(:accept_api_auth) ? klass.accept_api_auth.map(&:to_s) : []
  end
  format_requirement = route.path.requirements[:format]

  {
    path: route.path.spec.to_s,
    methods: route.verb.to_s.split('|'),
    action: "#{controller}##{action}",
    apiAuth: actions.include?(action),
    defaultFormat: route.defaults[:format],
    jsonSuffixAllowed: format_requirement.nil? || /\A(?:#{format_requirement})\z/.match?('json')
  }
end

version = [Redmine::VERSION::MAJOR, Redmine::VERSION::MINOR, Redmine::VERSION::TINY].join('.')
puts JSON.generate({version: version, routes: routes})
