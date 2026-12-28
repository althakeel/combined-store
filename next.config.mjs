/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['exceljs'],
  onDemandEntries: {
    maxInactiveAge: 30 * 60 * 1000,
    pagesBufferLength: 20,
  },
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'store1920-images.s3.ap-south-1.amazonaws.com' },
      { protocol: 'https', hostname: 'hamody-uploads.s3.ap-south-1.amazonaws.com' },
      { protocol: 'https', hostname: '**.amazonaws.com' },
    ],
  },
};

export default nextConfig;
