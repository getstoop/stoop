package app

import (
	"github.com/getstoop/stoop/gen/stoop/auth/v1/authv1connect"
	"github.com/getstoop/stoop/gen/stoop/chat/v1/chatv1connect"
	"github.com/getstoop/stoop/gen/stoop/files/v1/filesv1connect"
	"github.com/getstoop/stoop/gen/stoop/instance/v1/instancev1connect"
	"github.com/getstoop/stoop/gen/stoop/integrations/v1/integrationsv1connect"
	"github.com/getstoop/stoop/gen/stoop/push/v1/pushv1connect"
	"github.com/getstoop/stoop/gen/stoop/voice/v1/voicev1connect"
	"github.com/getstoop/stoop/internal/authctx"
)

var (
	public    = authctx.Rule{Public: true}
	anyCaller = authctx.Rule{}
)

func needs(a ...authctx.Action) authctx.Rule { return authctx.Rule{AnyOf: a} }

// confirmed is needs plus a recent sign-in: for what hands out lasting
// access (a password, a role, the server's sign-in or email set-up, a
// token or a signing secret), which a stolen admin session must not be able to
// take (identity.md → Confirm it's you).
func confirmed(a ...authctx.Action) authctx.Rule {
	return authctx.Rule{AnyOf: a, Recent: true}
}

// whileHeld lets rule serve a caller held for want of an email address:
// only what it takes to add one, confirm it's them, leave, or go
// (identity.md → Email address).
func whileHeld(rule authctx.Rule) authctx.Rule {
	rule.WhileHeld = true
	return rule
}

// procedures classifies every Connect procedure for the credential gate. A
// procedure serving both space channels and direct messages lists both
// actions; the handler narrows to one once it knows which. The identity
// gate stays in the owning module. procedures_test.go fails on any
// procedure missing here.
var procedures = map[string]authctx.Rule{
	chatv1connect.ChatServiceStudioProcedure:                  needs(authctx.MessagesRead),
	chatv1connect.ChatServiceRunCreationProcedure:             needs(authctx.MessagesRead),
	authv1connect.AuthServiceRegisterProcedure:                public,
	authv1connect.AuthServiceLoginProcedure:                   public,
	authv1connect.AuthServiceLogoutProcedure:                  whileHeld(anyCaller),
	authv1connect.AuthServiceGetMeProcedure:                   whileHeld(anyCaller),
	authv1connect.AuthServiceGetUserProfileProcedure:          anyCaller,
	authv1connect.AuthServiceUpdateProfileProcedure:           needs(authctx.ProfileManage),
	authv1connect.AuthServiceSetDoNotDisturbProcedure:         needs(authctx.ProfileManage),
	authv1connect.AuthServiceReportTimeZoneProcedure:          needs(authctx.ProfileManage),
	authv1connect.AuthServiceAcceptTermsProcedure:             whileHeld(needs(authctx.ProfileManage)),
	authv1connect.AuthServiceChangePasswordProcedure:          needs(authctx.AccountSecurity),
	authv1connect.AuthServiceRequestEmailChangeProcedure:      whileHeld(needs(authctx.AccountSecurity)),
	authv1connect.AuthServiceResendEmailConfirmationProcedure: whileHeld(needs(authctx.AccountSecurity)),
	authv1connect.AuthServiceCancelEmailChangeProcedure:       whileHeld(needs(authctx.AccountSecurity)),
	authv1connect.AuthServiceRemoveEmailProcedure:             needs(authctx.AccountSecurity),
	authv1connect.AuthServiceConfirmEmailProcedure:            public,
	authv1connect.AuthServiceRequestPasswordResetProcedure:    public,
	authv1connect.AuthServiceGetPasswordResetProcedure:        public,
	authv1connect.AuthServiceCompletePasswordResetProcedure:   public,
	authv1connect.AuthServiceListIdentitiesProcedure:          whileHeld(needs(authctx.AccountSecurity)),
	authv1connect.AuthServiceUnlinkIdentityProcedure:          needs(authctx.AccountSecurity),
	authv1connect.AuthServiceDeleteAccountProcedure:           whileHeld(needs(authctx.AccountSecurity)),
	authv1connect.AuthServiceListSessionsProcedure:            whileHeld(needs(authctx.AccountSecurity)),
	authv1connect.AuthServiceSignOutEverywhereProcedure:       needs(authctx.AccountSecurity),
	authv1connect.AuthServiceReauthenticateProcedure:          whileHeld(needs(authctx.AccountSecurity)),
	authv1connect.AuthServiceCreatePersonalTokenProcedure:     needs(authctx.AccountSecurity),
	authv1connect.AuthServiceListPersonalTokensProcedure:      needs(authctx.AccountSecurity),
	authv1connect.AuthServiceRevokePersonalTokenProcedure:     needs(authctx.AccountSecurity),

	// The setup and login screens need it before anyone has an account.
	instancev1connect.InstanceServiceGetInstanceStatusProcedure:    public,
	instancev1connect.InstanceServiceListInstanceAdminsProcedure:   anyCaller,
	instancev1connect.InstanceServiceGetBuildInfoProcedure:         needs(authctx.InstanceRead),
	instancev1connect.InstanceServiceGetUpdateProcedure:            needs(authctx.InstanceRead),
	instancev1connect.InstanceServiceListUsersProcedure:            needs(authctx.InstanceRead),
	instancev1connect.InstanceServiceGetReachabilityProcedure:      needs(authctx.InstanceRead),
	instancev1connect.InstanceServiceGetLoginProvidersProcedure:    needs(authctx.InstanceRead),
	instancev1connect.InstanceServiceUpdateSettingsProcedure:       needs(authctx.InstanceSettingsManage),
	instancev1connect.InstanceServicePreviewRetentionProcedure:     needs(authctx.InstanceSettingsManage),
	instancev1connect.InstanceServiceUpdateReachabilityProcedure:   needs(authctx.InstanceSettingsManage),
	instancev1connect.InstanceServiceUpdateLoginProvidersProcedure: confirmed(authctx.InstanceSettingsManage),
	instancev1connect.InstanceServiceGetEmailSettingsProcedure:     needs(authctx.InstanceRead),
	instancev1connect.InstanceServiceUpdateEmailSettingsProcedure:  confirmed(authctx.InstanceSettingsManage),
	instancev1connect.InstanceServiceSendTestEmailProcedure:        needs(authctx.InstanceSettingsManage),
	instancev1connect.InstanceServiceSetUserRoleProcedure:          confirmed(authctx.InstanceUsersManage),
	instancev1connect.InstanceServiceTransferOwnershipProcedure:    confirmed(authctx.InstanceUsersManage),
	instancev1connect.InstanceServiceSetUserActiveProcedure:        needs(authctx.InstanceUsersManage),
	instancev1connect.InstanceServiceResetUserPasswordProcedure:    confirmed(authctx.InstanceUsersManage),
	instancev1connect.InstanceServiceRenameUserProcedure:           needs(authctx.InstanceUsersManage),
	instancev1connect.InstanceServiceSetUsernameFrozenProcedure:    needs(authctx.InstanceUsersManage),
	instancev1connect.InstanceServiceClearUserProfileProcedure:     needs(authctx.InstanceUsersManage),
	instancev1connect.InstanceServiceListUserTokensProcedure:       needs(authctx.InstanceUsersManage),
	instancev1connect.InstanceServiceRevokeUserTokenProcedure:      needs(authctx.InstanceUsersManage),
	// The Diagnostics tab: read-only.
	instancev1connect.InstanceServiceGetHealthProcedure:        needs(authctx.InstanceRead),
	instancev1connect.InstanceServiceGetLiveStatsProcedure:     needs(authctx.InstanceRead),
	instancev1connect.InstanceServiceGetDatabaseStatsProcedure: needs(authctx.InstanceRead),
	instancev1connect.InstanceServiceGetRequestStatsProcedure:  needs(authctx.InstanceRead),
	instancev1connect.InstanceServiceListJobsProcedure:         needs(authctx.InstanceRead),

	// Members read a space's hooks; the handler requires
	// instance.integrations.manage for the server-wide list.
	integrationsv1connect.IntegrationServiceListWebhooksProcedure:       needs(authctx.SpaceRead),
	integrationsv1connect.IntegrationServiceCreateOutgoingProcedure:     confirmed(authctx.InstanceIntegrationsManage),
	integrationsv1connect.IntegrationServiceUpdateOutgoingProcedure:     confirmed(authctx.InstanceIntegrationsManage),
	integrationsv1connect.IntegrationServiceDeleteWebhookProcedure:      needs(authctx.InstanceIntegrationsManage),
	integrationsv1connect.IntegrationServiceRotateSecretProcedure:       confirmed(authctx.InstanceIntegrationsManage),
	integrationsv1connect.IntegrationServiceTestWebhookProcedure:        needs(authctx.InstanceIntegrationsManage),
	integrationsv1connect.IntegrationServiceListDeliveriesProcedure:     needs(authctx.InstanceIntegrationsManage),
	integrationsv1connect.IntegrationServiceRedeliverDeliveryProcedure:  needs(authctx.InstanceIntegrationsManage),
	integrationsv1connect.IntegrationServiceListBotsProcedure:           needs(authctx.InstanceIntegrationsManage),
	integrationsv1connect.IntegrationServiceCreateBotProcedure:          confirmed(authctx.InstanceIntegrationsManage),
	integrationsv1connect.IntegrationServiceUpdateBotProcedure:          needs(authctx.InstanceIntegrationsManage),
	integrationsv1connect.IntegrationServiceAddBotToSpaceProcedure:      needs(authctx.InstanceIntegrationsManage),
	integrationsv1connect.IntegrationServiceRemoveBotFromSpaceProcedure: needs(authctx.InstanceIntegrationsManage),
	integrationsv1connect.IntegrationServiceDeactivateBotProcedure:      needs(authctx.InstanceIntegrationsManage),
	integrationsv1connect.IntegrationServiceCreateBotTokenProcedure:     confirmed(authctx.InstanceIntegrationsManage),
	integrationsv1connect.IntegrationServiceRevokeBotTokenProcedure:     needs(authctx.InstanceIntegrationsManage),
	// A read of what a bot may do in a space, for its profile: reading the
	// space, as the member list behind the profile is. The handler gives
	// each space only to its admins and owner and refuses bots.
	integrationsv1connect.IntegrationServiceGetBotAccessProcedure: needs(authctx.SpaceRead),

	filesv1connect.FileServiceUploadAvatarProcedure:       needs(authctx.ProfileManage),
	filesv1connect.FileServiceUploadBotAvatarProcedure:    needs(authctx.InstanceIntegrationsManage),
	filesv1connect.FileServiceUploadSpaceIconProcedure:    needs(authctx.SpaceManage),
	filesv1connect.FileServiceUploadInstanceIconProcedure: needs(authctx.InstanceSettingsManage),
	filesv1connect.FileServiceRemoveInstanceIconProcedure: needs(authctx.InstanceSettingsManage),
	filesv1connect.FileServiceGetStorageUsageProcedure:    needs(authctx.InstanceRead),
	filesv1connect.FileServiceSweepFilesProcedure:         needs(authctx.InstanceFilesManage),

	voicev1connect.VoiceServiceJoinVoiceChannelProcedure: needs(authctx.VoiceJoin),

	// A device's notifications. The handler also refuses any credential
	// but a session, which is what a subscription belongs to.
	pushv1connect.PushServiceGetPushConfigProcedure:            needs(authctx.PreferencesManage),
	pushv1connect.PushServiceRegisterPushSubscriptionProcedure: needs(authctx.PreferencesManage),
	pushv1connect.PushServiceUpdatePushSubscriptionProcedure:   needs(authctx.PreferencesManage),
	pushv1connect.PushServiceDeletePushSubscriptionProcedure:   needs(authctx.PreferencesManage),

	chatv1connect.ChatServiceCreateSpaceProcedure: needs(authctx.SpacesCreate),
	chatv1connect.ChatServiceListSpacesProcedure:  anyCaller,
	// The server admin's Spaces page: every space, including ones the
	// caller isn't in.
	chatv1connect.ChatServiceListAllSpacesProcedure: needs(authctx.InstanceRead),
	chatv1connect.ChatServiceGetSpaceProcedure:      needs(authctx.SpaceRead),
	// By invite for anyone; by space id only with spaces.join_any, which
	// the handler checks.
	chatv1connect.ChatServiceJoinSpaceProcedure:         anyCaller,
	chatv1connect.ChatServiceLeaveSpaceProcedure:        needs(authctx.PreferencesManage),
	chatv1connect.ChatServiceUpdateSpaceProcedure:       needs(authctx.SpaceManage),
	chatv1connect.ChatServiceTransferOwnershipProcedure: needs(authctx.SpaceTransfer),
	chatv1connect.ChatServiceDeleteSpaceProcedure:       needs(authctx.SpaceDelete),

	chatv1connect.ChatServiceCreateInviteProcedure: needs(authctx.InvitesCreate),
	chatv1connect.ChatServiceListInvitesProcedure:  needs(authctx.InvitesCreate),
	// Revoking an invite and seeing who joined through it: the creator's
	// to do with either invite grant, anyone else's with invites.manage;
	// the handler tells the two apart.
	chatv1connect.ChatServiceRevokeInviteProcedure:   needs(authctx.InvitesCreate, authctx.InvitesManage),
	chatv1connect.ChatServiceListInviteUsesProcedure: needs(authctx.InvitesCreate, authctx.InvitesManage),
	// An invited stranger sees the space behind their code before they
	// have an account to see it with.
	chatv1connect.ChatServiceLookupInviteProcedure: public,

	chatv1connect.ChatServiceGetMemberProcedure:     needs(authctx.SpaceRead),
	chatv1connect.ChatServiceListMembersProcedure:   needs(authctx.SpaceRead),
	chatv1connect.ChatServiceSetMemberRoleProcedure: needs(authctx.MembersManage),
	chatv1connect.ChatServiceKickMemberProcedure:    needs(authctx.MembersManage),
	chatv1connect.ChatServiceAddMemberProcedure:     needs(authctx.MembersManage),
	chatv1connect.ChatServiceBanMemberProcedure:     needs(authctx.MembersManage),
	chatv1connect.ChatServiceUnbanMemberProcedure:   needs(authctx.MembersManage),
	chatv1connect.ChatServiceListBansProcedure:      needs(authctx.MembersManage),

	chatv1connect.ChatServiceListGroupsProcedure:  needs(authctx.SpaceRead),
	chatv1connect.ChatServiceCreateGroupProcedure: needs(authctx.MembersManage),
	chatv1connect.ChatServiceUpdateGroupProcedure: needs(authctx.MembersManage),
	chatv1connect.ChatServiceDeleteGroupProcedure: needs(authctx.MembersManage),

	// The server's custom emoji: anyone signed in lists them; adding and
	// removing need emoji.manage, which no bot token carries, and the
	// handler applies the emoji_creation setting.
	chatv1connect.ChatServiceListCustomEmojiProcedure:   anyCaller,
	chatv1connect.ChatServiceAddCustomEmojiProcedure:    needs(authctx.EmojiManage),
	chatv1connect.ChatServiceRemoveCustomEmojiProcedure: needs(authctx.EmojiManage),

	chatv1connect.ChatServiceBlockUserProcedure:        needs(authctx.PreferencesManage),
	chatv1connect.ChatServiceUnblockUserProcedure:      needs(authctx.PreferencesManage),
	chatv1connect.ChatServiceListBlockedUsersProcedure: needs(authctx.PreferencesManage),
	chatv1connect.ChatServiceSetChannelMutedProcedure:  needs(authctx.PreferencesManage),
	chatv1connect.ChatServiceSetSpaceMutedProcedure:    needs(authctx.PreferencesManage),
	chatv1connect.ChatServiceMarkChannelReadProcedure:  needs(authctx.PreferencesManage),
	chatv1connect.ChatServiceSetThreadMutedProcedure:   needs(authctx.PreferencesManage),
	chatv1connect.ChatServiceListThreadMutesProcedure:  needs(authctx.PreferencesManage),
	chatv1connect.ChatServiceMarkThreadReadProcedure:   needs(authctx.PreferencesManage),

	chatv1connect.ChatServiceCreateChannelProcedure:       needs(authctx.ChannelsManage),
	chatv1connect.ChatServiceListChannelsProcedure:        needs(authctx.SpaceRead),
	chatv1connect.ChatServiceListAllChannelsProcedure:     needs(authctx.ChannelsManage),
	chatv1connect.ChatServiceListChannelMembersProcedure:  needs(authctx.SpaceRead),
	chatv1connect.ChatServiceAddChannelMembersProcedure:   needs(authctx.ChannelsManage),
	chatv1connect.ChatServiceRemoveChannelMemberProcedure: needs(authctx.ChannelsManage),
	chatv1connect.ChatServiceLeaveChannelProcedure:        needs(authctx.PreferencesManage),
	chatv1connect.ChatServiceUpdateChannelProcedure:       needs(authctx.ChannelsManage),
	chatv1connect.ChatServiceDeleteChannelProcedure:       needs(authctx.ChannelsManage),
	chatv1connect.ChatServiceReorderChannelsProcedure:     needs(authctx.ChannelsManage),
	chatv1connect.ChatServiceSetMessagePinnedProcedure:    needs(authctx.ChannelsManage),

	chatv1connect.ChatServiceSendMessageProcedure:    needs(authctx.MessagesPost, authctx.DMsPost),
	chatv1connect.ChatServiceCreatePollProcedure:     needs(authctx.MessagesPost, authctx.DMsPost),
	chatv1connect.ChatServiceSetPollVoteProcedure:    needs(authctx.MessagesPost, authctx.DMsPost),
	chatv1connect.ChatServiceClosePollProcedure:      needs(authctx.MessagesPost, authctx.DMsPost),
	chatv1connect.ChatServiceCreateReminderProcedure: needs(authctx.MessagesPost, authctx.DMsPost),
	chatv1connect.ChatServiceDeleteReminderProcedure: needs(authctx.MessagesPost, authctx.DMsPost),
	// Events live in a space's text channels only, so no DM grant opens these.
	chatv1connect.ChatServiceCreateEventProcedure:        needs(authctx.MessagesPost),
	chatv1connect.ChatServiceSetEventResponseProcedure:   needs(authctx.MessagesPost),
	chatv1connect.ChatServiceListEventsProcedure:         needs(authctx.MessagesRead),
	chatv1connect.ChatServiceUpdateEventProcedure:        needs(authctx.MessagesPost),
	chatv1connect.ChatServiceCancelEventProcedure:        needs(authctx.MessagesPost),
	chatv1connect.ChatServiceEditMessageProcedure:        needs(authctx.MessagesPost, authctx.DMsPost),
	chatv1connect.ChatServiceDeleteMessageProcedure:      needs(authctx.MessagesPost, authctx.DMsPost),
	chatv1connect.ChatServiceDismissLinkPreviewProcedure: needs(authctx.MessagesPost, authctx.DMsPost),
	chatv1connect.ChatServiceDeleteThreadProcedure:       needs(authctx.MessagesModerate),
	chatv1connect.ChatServiceToggleReactionProcedure:     needs(authctx.MessagesPost, authctx.DMsPost),
	chatv1connect.ChatServiceListMessagesProcedure:       needs(authctx.MessagesRead, authctx.DMsRead),
	chatv1connect.ChatServiceListChangesProcedure:        needs(authctx.MessagesRead, authctx.DMsRead),
	chatv1connect.ChatServiceListPinnedMessagesProcedure: needs(authctx.MessagesRead, authctx.DMsRead),
	chatv1connect.ChatServiceSearchMessagesProcedure:     needs(authctx.MessagesRead),

	chatv1connect.ChatServiceOpenDirectMessageProcedure:           needs(authctx.DMsPost),
	chatv1connect.ChatServiceListDirectMessagesProcedure:          needs(authctx.DMsRead),
	chatv1connect.ChatServiceSetDirectMessageClosedProcedure:      needs(authctx.PreferencesManage),
	chatv1connect.ChatServiceListDirectMessageCandidatesProcedure: needs(authctx.DMsRead),

	// Reporting a message needs only the grant to read it; the handler
	// refuses a direct message.
	chatv1connect.ChatServiceReportMessageProcedure:        needs(authctx.MessagesRead),
	chatv1connect.ChatServiceListMessageReportsProcedure:   needs(authctx.MessagesModerate),
	chatv1connect.ChatServiceResolveMessageReportProcedure: needs(authctx.MessagesModerate),

	// Reporting a person is open to any signed-in person, as blocking is;
	// the cases go to the server's admins.
	chatv1connect.ChatServiceReportUserProcedure:        needs(authctx.PreferencesManage),
	chatv1connect.ChatServiceListUserReportsProcedure:   needs(authctx.InstanceUsersManage),
	chatv1connect.ChatServiceResolveUserReportProcedure: needs(authctx.InstanceUsersManage),

	chatv1connect.ChatServiceListActivityCardsProcedure: needs(authctx.ActivityRead),
	chatv1connect.ChatServiceListReactionCardsProcedure: needs(authctx.ActivityRead),
	chatv1connect.ChatServiceMarkActivityReadProcedure:  needs(authctx.ActivityRead),
}
