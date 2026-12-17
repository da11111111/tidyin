Pod::Spec.new do |s|
  s.name = 'TidyinUnRAR'
  s.version = '7.3.3'
  s.summary = 'Official UnRAR read-only library for tidyin'
  s.homepage = 'https://www.rarlab.com/rar_add.htm'
  s.license = { :type => 'UnRAR', :file => 'license.txt' }
  s.author = 'Alexander Roshal'
  s.source = {
    :http => 'https://www.rarlab.com/rar/unrarsrc-7.3.3.tar.gz',
    :sha256 => 'd4221a218c58be33154e0aba4249b6f5eb022e9f72fa7ba3d61906f63be8c970',
    :flatten => true,
  }
  s.platform = :ios, '16.4'
  sources = %w[
    rar strlist strfn pathfn smallfn global file filefn filcreat archive arcread unicode system
    crypt crc rawread encname resource match timefn rdwrfn consio options errhnd rarvm secpassword
    rijndael getbits sha1 sha256 blake2s hash extinfo extract volume list find unpack headers
    threadpool rs16 cmddata ui largepage filestr scantree dll qopen
  ]
  s.source_files = sources.map { |name| "#{name}.cpp" } + ['*.hpp']
  s.preserve_paths = '*.cpp', 'license.txt'
  s.private_header_files = '*.hpp'
  s.pod_target_xcconfig = {
    'CLANG_CXX_LANGUAGE_STANDARD' => 'c++17',
    'GCC_PREPROCESSOR_DEFINITIONS' => '$(inherited) RARDLL=1 _FILE_OFFSET_BITS=64 _LARGEFILE_SOURCE=1',
  }
end
