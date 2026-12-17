Pod::Spec.new do |s|
  s.name = 'TidyinRARBridge'
  s.version = '0.1.0'
  s.summary = 'Streaming C interface to UnRAR for tidyin'
  s.homepage = 'https://github.com/da11111111/tidyin'
  s.license = { :type => 'Proprietary' }
  s.author = 'tidyin'
  s.source = { :git => 'https://github.com/da11111111/tidyin.git' }
  s.platform = :ios, '16.4'
  s.source_files = 'TidyinRARBridge.{h,cpp}'
  s.dependency 'TidyinUnRAR', '= 7.3.3'
  s.pod_target_xcconfig = {
    'CLANG_CXX_LANGUAGE_STANDARD' => 'c++17',
    'HEADER_SEARCH_PATHS' => '$(inherited) "$(PODS_ROOT)/TidyinUnRAR"',
  }
end
