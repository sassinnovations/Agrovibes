import type { NavigatorScreenParams } from "@react-navigation/native";
import type { MarketStackParamList } from "./MarketStackNavigator";
import type { LearnStackParamList } from "./LearnStackNavigator";

export type ProviderRentalTabParams = {
  initialTab?: "inventory" | "bookings" | "payments" | "reports";
  bookingStatus?: "All" | "Pending" | "Confirmed" | "Completed" | "Cancelled";
  focusBookingTitle?: string;
  navNonce?: number;
};

export type MainTabParamList = {
  Home: undefined;
  Search: { focusBookings?: boolean; focusTitle?: string; navNonce?: number } | undefined;
  Market: NavigatorScreenParams<MarketStackParamList>;
  Learn: NavigatorScreenParams<LearnStackParamList>;
  Services: undefined;
  Messages: undefined;
  Profile: undefined;
};

export type RootStackParamList = {
  Splash: undefined;
  InitialSetup: undefined;
  AuthChoice: { initialMode?: "register" | "login"; passwordResetSuccess?: boolean; loginPhone?: string } | undefined;
  OtpVerify: { phone: string };
  ForgotPassword: undefined;
  ForgotPasswordOtp: { phone: string };
  PersonalInfo: undefined;
  RoleSelection: undefined;
  BuyerInterests: undefined;
  BuyerDelivery: undefined;
  BuyerWalkthrough: undefined;
  SellerFarm: undefined;
  SellerKYC: undefined;
  SellerBank: undefined;
  ExpertDomain: undefined;
  ExpertCredentials: undefined;
  ExpertVerification: undefined;
  SecurityVerification: undefined;
  Main: NavigatorScreenParams<MainTabParamList> | undefined;
  ProviderMain:
    | {
        screen?: "Overview" | "Rental" | "Listing" | "Services" | "Profile";
        params?: ProviderRentalTabParams;
      }
    | undefined;
  ProviderNewListing: undefined;
  ProviderTractor: undefined;
  ProviderPayouts: undefined;
  InstructorStudio: undefined;
  EditProfile: undefined;
  Weather: undefined;
  DiscoverSearch: undefined;
  RentalCategory: { categoryId: string; location: string; lat?: number; lng?: number; sub?: string; focusListingId?: string; autoBook?: boolean };
  RentalBooking: { listingId: string; title: string; category: string; location: string };
  RentalCart: { location?: string; bookingId?: number } | undefined;
  PlantHealth: undefined;
  PlantHealthScan: { plantId?: number; plantName?: string; photoRequests?: string[] } | undefined;
  PlantHealthResult: { scanId: number };
  PlantHealthPlant: { plantId: number };
  Schemes: undefined;
  SchemeDetail: { schemeId: string };
  PublicProfile: { userId?: number; userName: string; userKey?: string; avatarUrl?: string | null };
  DirectChat: {
    peerUserId: number;
    peerName: string;
    peerKey?: string;
    peerUsername?: string;
    peerAvatarUrl?: string | null;
    isMessageRequest?: boolean;
    autoStartCall?: "voice" | "video";
    incomingCall?: { roomName: string; mode: "voice" | "video"; callerId: number; autoAccept?: boolean };
  };
  MessageRequests: undefined;
  SettingsMenu: undefined;
  ProviderOnboarding: undefined;
  ProviderTerms: undefined;
  ProviderOfferRole: undefined;
  ProviderRegistrationType: { track?: "rental" | "service" | "both" } | undefined;
  ProviderPersonalDetails:
    | { track?: "rental" | "service" | "both"; registrationType?: "individual" | "business" }
    | undefined;
  ProviderBankDetails:
    | { track?: "rental" | "service" | "both"; registrationType?: "individual" | "business" }
    | undefined;
  ProviderKycVerification:
    | { track?: "rental" | "service" | "both"; registrationType?: "individual" | "business" }
    | undefined;
  ProviderPanVerification:
    | { track?: "rental" | "service" | "both"; registrationType?: "individual" | "business" }
    | undefined;
  ProviderVerification:
    | { track?: "rental" | "service" | "both"; registrationType?: "individual" | "business" }
    | undefined;
  SavedSettings: undefined;
  YourActivity: undefined;
  YourActivityLikes: undefined;
  YourActivityComments: undefined;
  YourActivityMentionsTags: undefined;
  YourActivityRecentlyDeleted: undefined;
  YourActivityPosts: undefined;
  YourActivityDrops: undefined;
  YourActivityInterested: undefined;
  YourActivityNotInterested: undefined;
  YourActivityRecentSearches: undefined;
  YourActivityWatchHistory: undefined;
  YourActivityShares: undefined;
  YourActivityHighlights: undefined;
  YourActivityArchived: undefined;
  YourActivityTimeManagement: undefined;
  YourActivityLinkHistory: undefined;
  YourActivityAccountHistory: undefined;
  LanguageTranslations: undefined;
  NotificationsSettings: undefined;
  AccountCenter: undefined;
  ProfilesPersonalDetails: undefined;
  PasswordSecurity: undefined;
  ChangePassword: undefined;
  TwoFactorAuth: undefined;
  EmailVerification: undefined;
  VerificationSelfie: undefined;
  SaveLogin: undefined;
  WhereLoggedIn: undefined;
  LoginActivity: { accountName?: string; userId?: number } | undefined;
  LoginDeviceDetail: { sessionId: string };
  SecurityCheckup: undefined;
  ConnectedExperiences: undefined;
  SharingAcrossProfiles: undefined;
  MemoriesFromInstagram: undefined;
  ShowingProfileLinks: undefined;
  SyncingProfilePictures: undefined;
  ManagingAvatars: undefined;
  YourInformationPermissions: undefined;
  AboutAccountsCentre: undefined;
  SearchHistory: undefined;
  AutoClearSearchHistory: undefined;
  HowAutoClearingWorks: undefined;
  ActivityOffCropvibe: undefined;
  ManageAccounts: undefined;
  ManageAccountOptions: undefined;
  DeactivateDeleteChoice: undefined;
  DeactivateDeleteContinue: undefined;
  ActivityAcrossPartners: undefined;
  ConfirmItsYou: {
    title?: string;
    description?: string;
    action?: "clearOffCropvibeActivity" | "managePartnerActivity" | "disconnectFutureActivity";
    profileId?: string;
  };
  ClearPreviousActivity: undefined;
  WhatYouShouldKnow: undefined;
  UploadContacts: undefined;
  ConnectedApps: undefined;
  Privacy: undefined;
  BlockedAccounts: undefined;
  About: undefined;
};
