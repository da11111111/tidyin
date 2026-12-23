Pod::Spec.new do |s|
  s.name = 'SMBClient'
  s.version = '0.3.1'
  s.summary = 'SMB 2 client written in Swift'
  s.homepage = 'https://github.com/kishikawakatsumi/SMBClient'
  s.license = { :type => 'MIT', :file => 'LICENSE' }
  s.author = 'Kishikawa Katsumi'
  s.source = {
    :git => 'https://github.com/kishikawakatsumi/SMBClient.git',
    :commit => 'e636c2b2458930770932a36d311ec9d478575b90',
  }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.source_files = 'Sources/SMBClient/**/*.swift'
end
