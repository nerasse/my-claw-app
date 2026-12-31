# Run on a clean, disposable iOS build checkout. Ordinary iOS builds do not need this package.
require 'xcodeproj'

archive, digest = ARGV
abort 'Usage: bundle exec ruby ios/GuidedSSH/enable.rb ARCHIVE SHA256' unless ARGV.length == 2

project = Xcodeproj::Project.open(File.expand_path('../MyClawApp.xcodeproj', __dir__))
target = project.targets.find { |item| item.name == 'MyClawApp' }
abort 'Expected the MyClawApp target' unless target
resources = File.join(__dir__, 'Sources/GuidedSSH/Resources')
prepare = File.expand_path('../../scripts/prepare-guided.cjs', __dir__)
system('node', prepare, archive, digest, resources, exception: true)
easy = File.join(resources, 'easy')
expected = %w[README.txt check.sh receive.sh myclaw-easy.bin]
abort 'Unexpected guided installation resources' unless Dir.children(easy).sort == expected.sort &&
  expected.all? { |name| File.lstat(File.join(easy, name)).file? }

objects = Xcodeproj::Project::Object
packages = project.root_object.package_references
package = packages.find { |item| item.is_a?(objects::XCLocalSwiftPackageReference) && item.relative_path == 'GuidedSSH' }
unless package
  package = project.new(objects::XCLocalSwiftPackageReference)
  package.relative_path = 'GuidedSSH'
  packages << package
end

products = target.package_product_dependencies
product = products.find { |item| item.product_name == 'GuidedSSH' }
if product
  abort 'A different package already provides GuidedSSH' unless product.package == package
else
  product = project.new(objects::XCSwiftPackageProductDependency)
  product.package = package
  product.product_name = 'GuidedSSH'
  products << product
end

frameworks = target.frameworks_build_phase.files
unless frameworks.any? { |item| item.product_ref == product }
  link = project.new(objects::PBXBuildFile)
  link.product_ref = product
  frameworks << link
end

root = project.main_group
bridge = root.groups.find { |item| item.path == 'GuidedSSH/Bridge' } ||
  root.new_group('GuidedSSHBridge', 'GuidedSSH/Bridge')
%w[EasySshModule.swift EasySshModule.m].each do |name|
  file = bridge.files.find { |item| item.path == name } || bridge.new_reference(name)
  target.source_build_phase.add_file_reference(file, true)
end
project.save
