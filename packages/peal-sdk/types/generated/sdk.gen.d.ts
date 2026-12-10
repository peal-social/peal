import type { Client, ClientMeta, Options as Options2, RequestResult, TDataShape } from './client/index.ts';
import type { AdCommentsDeleteData, AdCommentsDeleteErrors, AdCommentsDeleteResponses, AdCommentsListData, AdCommentsListErrors, AdCommentsListResponses, AdCommentsReplyData, AdCommentsReplyErrors, AdCommentsReplyResponses, AdRulesActivateData, AdRulesActivateErrors, AdRulesActivateResponses, AdRulesCreateData, AdRulesCreateErrors, AdRulesCreateResponses, AdRulesGetData, AdRulesGetErrors, AdRulesGetResponses, AdRulesListActivityData, AdRulesListActivityErrors, AdRulesListActivityResponses, AdRulesListData, AdRulesListErrors, AdRulesListResponses, AdRulesPauseData, AdRulesPauseErrors, AdRulesPauseResponses, AdRulesRemoveData, AdRulesRemoveErrors, AdRulesRemoveResponses, AdRulesUndoActivityData, AdRulesUndoActivityErrors, AdRulesUndoActivityResponses, AdRulesUpdateData, AdRulesUpdateErrors, AdRulesUpdateResponses, AdsAllowSpendingData, AdsAllowSpendingErrors, AdsAllowSpendingResponses, AdsBoostData, AdsBoostErrors, AdsBoostResponses, AdsBulkSetCampaignStatusData, AdsBulkSetCampaignStatusErrors, AdsBulkSetCampaignStatusResponses, AdsCreateAdSetData, AdsCreateAdSetErrors, AdsCreateAdSetResponses, AdsCreateCampaignData, AdsCreateCampaignErrors, AdsCreateCampaignResponses, AdsCreateStandaloneAdData, AdsCreateStandaloneAdErrors, AdsCreateStandaloneAdResponses, AdsCreativesConfirmStagedChangeData, AdsCreativesConfirmStagedChangeErrors, AdsCreativesConfirmStagedChangeResponses, AdsCreativesCreateAdsReportData, AdsCreativesCreateAdsReportErrors, AdsCreativesCreateAdsReportResponses, AdsCreativesCreateCreativeData, AdsCreativesCreateCreativeErrors, AdsCreativesCreateCreativeResponses, AdsCreativesCreateStagedChangeData, AdsCreativesCreateStagedChangeErrors, AdsCreativesCreateStagedChangeResponses, AdsCreativesDeleteAdVideoData, AdsCreativesDeleteAdVideoErrors, AdsCreativesDeleteAdVideoResponses, AdsCreativesDeleteCreativeData, AdsCreativesDeleteCreativeErrors, AdsCreativesDeleteCreativeResponses, AdsCreativesDeleteStagedChangeData, AdsCreativesDeleteStagedChangeErrors, AdsCreativesDeleteStagedChangeResponses, AdsCreativesGenerateAdPreviewData, AdsCreativesGenerateAdPreviewErrors, AdsCreativesGenerateAdPreviewResponses, AdsCreativesGetAdAnalyticsData, AdsCreativesGetAdAnalyticsErrors, AdsCreativesGetAdAnalyticsResponses, AdsCreativesGetAdPreviewData, AdsCreativesGetAdPreviewErrors, AdsCreativesGetAdPreviewResponses, AdsCreativesGetAdsPerformanceData, AdsCreativesGetAdsPerformanceErrors, AdsCreativesGetAdsPerformanceResponses, AdsCreativesGetAdsReportData, AdsCreativesGetAdsReportErrors, AdsCreativesGetAdsReportResponses, AdsCreativesGetAdsTimelineData, AdsCreativesGetAdsTimelineErrors, AdsCreativesGetAdsTimelineResponses, AdsCreativesGetCampaignAnalyticsData, AdsCreativesGetCampaignAnalyticsErrors, AdsCreativesGetCampaignAnalyticsResponses, AdsCreativesGetCreativeData, AdsCreativesGetCreativeErrors, AdsCreativesGetCreativeResponses, AdsCreativesGetStagedChangeData, AdsCreativesGetStagedChangeErrors, AdsCreativesGetStagedChangeResponses, AdsCreativesListAdImagesData, AdsCreativesListAdImagesErrors, AdsCreativesListAdImagesResponses, AdsCreativesListAdVideosData, AdsCreativesListAdVideosErrors, AdsCreativesListAdVideosResponses, AdsCreativesListCreativesData, AdsCreativesListCreativesErrors, AdsCreativesListCreativesResponses, AdsCreativesListStagedChangesData, AdsCreativesListStagedChangesErrors, AdsCreativesListStagedChangesResponses, AdsCreativesQueryAdsInsightsData, AdsCreativesQueryAdsInsightsErrors, AdsCreativesQueryAdsInsightsResponses, AdsCreativesRestageChangeData, AdsCreativesRestageChangeErrors, AdsCreativesRestageChangeResponses, AdsCreativesUpdateCreativeData, AdsCreativesUpdateCreativeErrors, AdsCreativesUpdateCreativeResponses, AdsCreativesUpdateStagedChangeData, AdsCreativesUpdateStagedChangeErrors, AdsCreativesUpdateStagedChangeResponses, AdsCreativesUploadAdImageData, AdsCreativesUploadAdImageErrors, AdsCreativesUploadAdImageResponses, AdsCreativesUploadAdVideoData, AdsCreativesUploadAdVideoErrors, AdsCreativesUploadAdVideoResponses, AdsDeleteAdData, AdsDeleteAdErrors, AdsDeleteAdResponses, AdsDeleteAdSetData, AdsDeleteAdSetErrors, AdsDeleteAdSetResponses, AdsDeleteCampaignData, AdsDeleteCampaignErrors, AdsDeleteCampaignResponses, AdsDisconnectAccountData, AdsDisconnectAccountErrors, AdsDisconnectAccountResponses, AdsDismissAlertData, AdsDismissAlertErrors, AdsDismissAlertResponses, AdsDuplicateAdData, AdsDuplicateAdErrors, AdsDuplicateAdResponses, AdsDuplicateAdSetData, AdsDuplicateAdSetErrors, AdsDuplicateAdSetResponses, AdsDuplicateCampaignData, AdsDuplicateCampaignErrors, AdsDuplicateCampaignResponses, AdsGetAccountData, AdsGetAccountErrors, AdsGetAccountInsightsData, AdsGetAccountInsightsErrors, AdsGetAccountInsightsResponses, AdsGetAccountResponses, AdsGetAdData, AdsGetAdErrors, AdsGetAdResponses, AdsGetAdReviewData, AdsGetAdReviewErrors, AdsGetAdReviewResponses, AdsGetAdSetData, AdsGetAdSetErrors, AdsGetAdSetResponses, AdsGetAdsTreeData, AdsGetAdsTreeErrors, AdsGetAdsTreeResponses, AdsGetBoostData, AdsGetBoostErrors, AdsGetBoostResponses, AdsGetCampaignData, AdsGetCampaignErrors, AdsGetCampaignInsightsData, AdsGetCampaignInsightsErrors, AdsGetCampaignInsightsResponses, AdsGetCampaignResponses, AdsGetPostInsightsData, AdsGetPostInsightsErrors, AdsGetPostInsightsResponses, AdsLeadsCreateCallAdData, AdsLeadsCreateCallAdErrors, AdsLeadsCreateCallAdResponses, AdsLeadsCreateLeadFormData, AdsLeadsCreateLeadFormErrors, AdsLeadsCreateLeadFormResponses, AdsLeadsCreateMessagingAdData, AdsLeadsCreateMessagingAdErrors, AdsLeadsCreateMessagingAdResponses, AdsLeadsCreateTestLeadData, AdsLeadsCreateTestLeadErrors, AdsLeadsCreateTestLeadResponses, AdsLeadsDeleteLeadData, AdsLeadsDeleteLeadErrors, AdsLeadsDeleteLeadFormData, AdsLeadsDeleteLeadFormErrors, AdsLeadsDeleteLeadFormResponses, AdsLeadsDeleteLeadResponses, AdsLeadsDeleteTestLeadData, AdsLeadsDeleteTestLeadErrors, AdsLeadsDeleteTestLeadResponses, AdsLeadsGetAdTrackingTagsData, AdsLeadsGetAdTrackingTagsErrors, AdsLeadsGetAdTrackingTagsResponses, AdsLeadsGetLeadFormData, AdsLeadsGetLeadFormErrors, AdsLeadsGetLeadFormResponses, AdsLeadsListFormLeadsData, AdsLeadsListFormLeadsErrors, AdsLeadsListFormLeadsResponses, AdsLeadsListLeadFormsData, AdsLeadsListLeadFormsErrors, AdsLeadsListLeadFormsResponses, AdsLeadsListLeadsData, AdsLeadsListLeadsErrors, AdsLeadsListLeadsResponses, AdsLeadsUpdateAdTrackingTagsData, AdsLeadsUpdateAdTrackingTagsErrors, AdsLeadsUpdateAdTrackingTagsResponses, AdsLeadsUpdateLeadData, AdsLeadsUpdateLeadErrors, AdsLeadsUpdateLeadResponses, AdsListAccountsData, AdsListAccountsErrors, AdsListAccountsResponses, AdsListAdsData, AdsListAdsErrors, AdsListAdSetsData, AdsListAdSetsErrors, AdsListAdSetsResponses, AdsListAdsResponses, AdsListAlertsData, AdsListAlertsErrors, AdsListAlertsResponses, AdsListBoostsData, AdsListBoostsErrors, AdsListBoostsResponses, AdsListCampaignsData, AdsListCampaignsErrors, AdsListCampaignsResponses, AdsListNetworksData, AdsListNetworksErrors, AdsListNetworksResponses, AdsPauseBoostData, AdsPauseBoostErrors, AdsPauseBoostResponses, AdsResumeBoostData, AdsResumeBoostErrors, AdsResumeBoostResponses, AdsSetAdSetStatusData, AdsSetAdSetStatusErrors, AdsSetAdSetStatusResponses, AdsSetAdStatusData, AdsSetAdStatusErrors, AdsSetAdStatusResponses, AdsSetCampaignStatusData, AdsSetCampaignStatusErrors, AdsSetCampaignStatusResponses, AdsStopBoostData, AdsStopBoostErrors, AdsStopBoostResponses, AdsStopSpendingData, AdsStopSpendingErrors, AdsStopSpendingResponses, AdsTargetingAddAudienceCompaniesData, AdsTargetingAddAudienceCompaniesErrors, AdsTargetingAddAudienceCompaniesResponses, AdsTargetingAddAudienceUsersData, AdsTargetingAddAudienceUsersErrors, AdsTargetingAddAudienceUsersResponses, AdsTargetingBrowseTargetingData, AdsTargetingBrowseTargetingErrors, AdsTargetingBrowseTargetingResponses, AdsTargetingCreateAudienceData, AdsTargetingCreateAudienceErrors, AdsTargetingCreateAudienceResponses, AdsTargetingDeleteAudienceData, AdsTargetingDeleteAudienceErrors, AdsTargetingDeleteAudienceResponses, AdsTargetingEstimateBidPricingData, AdsTargetingEstimateBidPricingErrors, AdsTargetingEstimateBidPricingResponses, AdsTargetingEstimateReachData, AdsTargetingEstimateReachErrors, AdsTargetingEstimateReachResponses, AdsTargetingGetAudienceData, AdsTargetingGetAudienceErrors, AdsTargetingGetAudienceResponses, AdsTargetingListAudiencesData, AdsTargetingListAudiencesErrors, AdsTargetingListAudiencesResponses, AdsTargetingListSavedAudiencesData, AdsTargetingListSavedAudiencesErrors, AdsTargetingListSavedAudiencesResponses, AdsTargetingRemoveAudienceUsersData, AdsTargetingRemoveAudienceUsersErrors, AdsTargetingRemoveAudienceUsersResponses, AdsTargetingSearchInterestsData, AdsTargetingSearchInterestsErrors, AdsTargetingSearchInterestsResponses, AdsTargetingSearchTargetingData, AdsTargetingSearchTargetingErrors, AdsTargetingSearchTargetingResponses, AdsTargetingUpdateAudienceData, AdsTargetingUpdateAudienceErrors, AdsTargetingUpdateAudienceResponses, AdsUpdateAdData, AdsUpdateAdErrors, AdsUpdateAdResponses, AdsUpdateAdSetData, AdsUpdateAdSetErrors, AdsUpdateAdSetResponses, AdsUpdateCampaignData, AdsUpdateCampaignErrors, AdsUpdateCampaignResponses, AnalyticsBestTimeData, AnalyticsBestTimeErrors, AnalyticsBestTimeResponses, AnalyticsContentDecayData, AnalyticsContentDecayErrors, AnalyticsContentDecayResponses, AnalyticsDailyMetricsData, AnalyticsDailyMetricsErrors, AnalyticsDailyMetricsResponses, AnalyticsDashboardData, AnalyticsDashboardErrors, AnalyticsDashboardResponses, AnalyticsDeltaData, AnalyticsDeltaErrors, AnalyticsDeltaResponses, AnalyticsExportData, AnalyticsExportErrors, AnalyticsExportResponses, AnalyticsExternalPostsData, AnalyticsExternalPostsErrors, AnalyticsExternalPostsResponses, AnalyticsFacebookPageDemographicsData, AnalyticsFacebookPageDemographicsErrors, AnalyticsFacebookPageDemographicsResponses, AnalyticsFacebookPageInsightsData, AnalyticsFacebookPageInsightsErrors, AnalyticsFacebookPageInsightsResponses, AnalyticsFacebookPostReactionsData, AnalyticsFacebookPostReactionsErrors, AnalyticsFacebookPostReactionsResponses, AnalyticsFollowerStatsData, AnalyticsFollowerStatsErrors, AnalyticsFollowerStatsResponses, AnalyticsGoogleBusinessPerformanceData, AnalyticsGoogleBusinessPerformanceErrors, AnalyticsGoogleBusinessPerformanceResponses, AnalyticsGoogleBusinessSearchKeywordsData, AnalyticsGoogleBusinessSearchKeywordsErrors, AnalyticsGoogleBusinessSearchKeywordsResponses, AnalyticsInstagramAccountInsightsData, AnalyticsInstagramAccountInsightsErrors, AnalyticsInstagramAccountInsightsResponses, AnalyticsInstagramDemographicsData, AnalyticsInstagramDemographicsErrors, AnalyticsInstagramDemographicsResponses, AnalyticsInstagramFollowerHistoryData, AnalyticsInstagramFollowerHistoryErrors, AnalyticsInstagramFollowerHistoryResponses, AnalyticsInstagramOnlineFollowersData, AnalyticsInstagramOnlineFollowersErrors, AnalyticsInstagramOnlineFollowersResponses, AnalyticsLinkedinFollowerDemographicsData, AnalyticsLinkedinFollowerDemographicsErrors, AnalyticsLinkedinFollowerDemographicsResponses, AnalyticsLinkedinOrganizationInsightsData, AnalyticsLinkedinOrganizationInsightsErrors, AnalyticsLinkedinOrganizationInsightsResponses, AnalyticsLinkedinPostReactionsData, AnalyticsLinkedinPostReactionsErrors, AnalyticsLinkedinPostReactionsResponses, AnalyticsPostingFrequencyData, AnalyticsPostingFrequencyErrors, AnalyticsPostingFrequencyResponses, AnalyticsPostsData, AnalyticsPostsErrors, AnalyticsPostsResponses, AnalyticsPostTimelineData, AnalyticsPostTimelineErrors, AnalyticsPostTimelineResponses, AnalyticsSyncExternalPostsData, AnalyticsSyncExternalPostsErrors, AnalyticsSyncExternalPostsResponses, AnalyticsTiktokAccountInsightsData, AnalyticsTiktokAccountInsightsErrors, AnalyticsTiktokAccountInsightsResponses, AnalyticsTiktokDemographicsData, AnalyticsTiktokDemographicsErrors, AnalyticsTiktokDemographicsResponses, AnalyticsYoutubeChannelInsightsData, AnalyticsYoutubeChannelInsightsErrors, AnalyticsYoutubeChannelInsightsResponses, AnalyticsYoutubeDailyViewsData, AnalyticsYoutubeDailyViewsErrors, AnalyticsYoutubeDailyViewsResponses, AnalyticsYoutubeDemographicsData, AnalyticsYoutubeDemographicsErrors, AnalyticsYoutubeDemographicsResponses, AnalyticsYoutubeVideoRetentionData, AnalyticsYoutubeVideoRetentionErrors, AnalyticsYoutubeVideoRetentionResponses, ApprovalsGetData, ApprovalsGetErrors, ApprovalsGetResponses, ApprovalsSetData, ApprovalsSetErrors, ApprovalsSetResponses, AuditLogsListData, AuditLogsListErrors, AuditLogsListResponses, AutomationsActionsData, AutomationsActionsErrors, AutomationsActionsResponses, AutomationsActivateData, AutomationsActivateErrors, AutomationsActivateResponses, AutomationsApproveRequestData, AutomationsApproveRequestErrors, AutomationsApproveRequestResponses, AutomationsBacktestData, AutomationsBacktestErrors, AutomationsBacktestResponses, AutomationsBacktestSpecData, AutomationsBacktestSpecErrors, AutomationsBacktestSpecResponses, AutomationsCatalogData, AutomationsCatalogErrors, AutomationsCatalogResponses, AutomationsControlsData, AutomationsControlsErrors, AutomationsControlsResponses, AutomationsCreateData, AutomationsCreateErrors, AutomationsCreateResponses, AutomationsCreateTemplateData, AutomationsCreateTemplateErrors, AutomationsCreateTemplateResponses, AutomationsGetApprovalData, AutomationsGetApprovalErrors, AutomationsGetApprovalResponses, AutomationsGetData, AutomationsGetErrors, AutomationsGetResponses, AutomationsGetRunData, AutomationsGetRunErrors, AutomationsGetRunResponses, AutomationsGetTemplateData, AutomationsGetTemplateErrors, AutomationsGetTemplateResponses, AutomationsInstallTemplateData, AutomationsInstallTemplateErrors, AutomationsInstallTemplateResponses, AutomationsListApprovalsData, AutomationsListApprovalsErrors, AutomationsListApprovalsResponses, AutomationsListChecksData, AutomationsListChecksErrors, AutomationsListChecksResponses, AutomationsListData, AutomationsListErrors, AutomationsListResponses, AutomationsListRunsData, AutomationsListRunsErrors, AutomationsListRunsResponses, AutomationsListTemplatesData, AutomationsListTemplatesErrors, AutomationsListTemplatesResponses, AutomationsPauseData, AutomationsPauseErrors, AutomationsPauseResponses, AutomationsPreviewData, AutomationsPreviewErrors, AutomationsPreviewResponses, AutomationsPreviewSpecData, AutomationsPreviewSpecErrors, AutomationsPreviewSpecResponses, AutomationsRejectRequestData, AutomationsRejectRequestErrors, AutomationsRejectRequestResponses, AutomationsRemoveData, AutomationsRemoveErrors, AutomationsRemoveResponses, AutomationsRemoveTemplateData, AutomationsRemoveTemplateErrors, AutomationsRemoveTemplateResponses, AutomationsTestData, AutomationsTestErrors, AutomationsTestResponses, AutomationsTestSampleData, AutomationsTestSampleErrors, AutomationsTestSampleResponses, AutomationsUpdateAdAccountControlsData, AutomationsUpdateAdAccountControlsErrors, AutomationsUpdateAdAccountControlsResponses, AutomationsUpdateControlsData, AutomationsUpdateControlsErrors, AutomationsUpdateControlsResponses, AutomationsUpdateData, AutomationsUpdateErrors, AutomationsUpdateResponses, AutomationsUpdateTemplateData, AutomationsUpdateTemplateErrors, AutomationsUpdateTemplateResponses, BroadcastsAddRecipientsData, BroadcastsAddRecipientsErrors, BroadcastsAddRecipientsResponses, BroadcastsCancelData, BroadcastsCancelErrors, BroadcastsCancelResponses, BroadcastsCreateData, BroadcastsCreateErrors, BroadcastsCreateResponses, BroadcastsDeleteData, BroadcastsDeleteErrors, BroadcastsDeleteResponses, BroadcastsGetData, BroadcastsGetErrors, BroadcastsGetResponses, BroadcastsListData, BroadcastsListErrors, BroadcastsListRecipientsData, BroadcastsListRecipientsErrors, BroadcastsListRecipientsResponses, BroadcastsListResponses, BroadcastsScheduleData, BroadcastsScheduleErrors, BroadcastsScheduleResponses, BroadcastsSendData, BroadcastsSendErrors, BroadcastsSendResponses, BroadcastsUpdateData, BroadcastsUpdateErrors, BroadcastsUpdateResponses, CommentAutomationsCreateData, CommentAutomationsCreateErrors, CommentAutomationsCreateResponses, CommentAutomationsDeleteData, CommentAutomationsDeleteErrors, CommentAutomationsDeleteResponses, CommentAutomationsGetData, CommentAutomationsGetErrors, CommentAutomationsGetResponses, CommentAutomationsListData, CommentAutomationsListErrors, CommentAutomationsListResponses, CommentAutomationsLogsData, CommentAutomationsLogsErrors, CommentAutomationsLogsResponses, CommentAutomationsPauseData, CommentAutomationsPauseErrors, CommentAutomationsPauseResponses, CommentAutomationsResumeData, CommentAutomationsResumeErrors, CommentAutomationsResumeResponses, CommentAutomationsUpdateData, CommentAutomationsUpdateErrors, CommentAutomationsUpdateResponses, CommentsArchiveData, CommentsArchiveErrors, CommentsArchiveResponses, CommentsConfirmData, CommentsConfirmErrors, CommentsConfirmResponses, CommentsGetData, CommentsGetErrors, CommentsGetResponses, CommentsHideData, CommentsHideErrors, CommentsHideResponses, CommentsLikeData, CommentsLikeErrors, CommentsLikeResponses, CommentsListData, CommentsListErrors, CommentsListResponses, CommentsPinData, CommentsPinErrors, CommentsPinResponses, CommentsPrivateReplyData, CommentsPrivateReplyErrors, CommentsPrivateReplyResponses, CommentsRemoveData, CommentsRemoveErrors, CommentsRemoveResponses, CommentsReopenData, CommentsReopenErrors, CommentsReopenResponses, CommentsReplyData, CommentsReplyErrors, CommentsReplyResponses, CommentsSetModerationStatusData, CommentsSetModerationStatusErrors, CommentsSetModerationStatusResponses, CommentsUnhideData, CommentsUnhideErrors, CommentsUnhideResponses, CommentsUnlikeData, CommentsUnlikeErrors, CommentsUnlikeResponses, CommentsUnpinData, CommentsUnpinErrors, CommentsUnpinResponses, ConnectCallbackData, ConnectCallbackErrors, ConnectCallbackResponses, ConnectChooseData, ConnectChooseErrors, ConnectChooseResponses, ConnectGetSelectionData, ConnectGetSelectionErrors, ConnectGetSelectionResponses, ConnectLinksCreateData, ConnectLinksCreateErrors, ConnectLinksCreateResponses, ConnectLinksGetData, ConnectLinksGetErrors, ConnectLinksGetResponses, ConnectLinksListData, ConnectLinksListErrors, ConnectLinksListResponses, ConnectLinksRevokeData, ConnectLinksRevokeErrors, ConnectLinksRevokeResponses, ConnectPlatformsData, ConnectPlatformsErrors, ConnectPlatformsResponses, ConnectSecretData, ConnectSecretErrors, ConnectSecretResponses, ConnectStartData, ConnectStartErrors, ConnectStartResponses, ContactsAutocompleteData, ContactsAutocompleteErrors, ContactsAutocompleteResponses, ContactsBulkData, ContactsBulkErrors, ContactsBulkResponses, ContactsChannelsData, ContactsChannelsErrors, ContactsChannelsResponses, ContactsCreateData, ContactsCreateErrors, ContactsCreateResponses, ContactsDeleteData, ContactsDeleteErrors, ContactsDeleteFieldData, ContactsDeleteFieldErrors, ContactsDeleteFieldResponses, ContactsDeleteResponses, ContactsGetData, ContactsGetErrors, ContactsGetResponses, ContactsListData, ContactsListErrors, ContactsListResponses, ContactsSetFieldData, ContactsSetFieldErrors, ContactsSetFieldResponses, ContactsUpdateData, ContactsUpdateErrors, ContactsUpdateResponses, ConversionEventsSendConversionEventsData, ConversionEventsSendConversionEventsErrors, ConversionEventsSendConversionEventsResponses, CustomFieldsCreateData, CustomFieldsCreateErrors, CustomFieldsCreateResponses, CustomFieldsDeleteData, CustomFieldsDeleteErrors, CustomFieldsDeleteResponses, CustomFieldsListData, CustomFieldsListErrors, CustomFieldsListResponses, CustomFieldsUpdateData, CustomFieldsUpdateErrors, CustomFieldsUpdateResponses, FeedsCreateData, FeedsCreateErrors, FeedsCreateResponses, FeedsDeleteData, FeedsDeleteErrors, FeedsDeleteResponses, FeedsGetData, FeedsGetErrors, FeedsGetResponses, FeedsItemsData, FeedsItemsErrors, FeedsItemsResponses, FeedsListData, FeedsListErrors, FeedsListResponses, FeedsMoveData, FeedsMoveErrors, FeedsMoveResponses, FeedsPauseData, FeedsPauseErrors, FeedsPauseResponses, FeedsPreviewData, FeedsPreviewErrors, FeedsPreviewResponses, FeedsResumeData, FeedsResumeErrors, FeedsResumeResponses, FeedsUpdateData, FeedsUpdateErrors, FeedsUpdateResponses, InboxAnalyticsConversationData, InboxAnalyticsConversationErrors, InboxAnalyticsConversationResponses, InboxAnalyticsConversationsData, InboxAnalyticsConversationsErrors, InboxAnalyticsConversationsResponses, InboxAnalyticsHeatmapData, InboxAnalyticsHeatmapErrors, InboxAnalyticsHeatmapResponses, InboxAnalyticsResponseTimeData, InboxAnalyticsResponseTimeErrors, InboxAnalyticsResponseTimeResponses, InboxAnalyticsSourceBreakdownData, InboxAnalyticsSourceBreakdownErrors, InboxAnalyticsSourceBreakdownResponses, InboxAnalyticsTopAccountsData, InboxAnalyticsTopAccountsErrors, InboxAnalyticsTopAccountsResponses, InboxAnalyticsVolumeData, InboxAnalyticsVolumeErrors, InboxAnalyticsVolumeResponses, InboxPostsLikeData, InboxPostsLikeErrors, InboxPostsLikeResponses, InboxPostsUnlikeData, InboxPostsUnlikeErrors, InboxPostsUnlikeResponses, LabelsAssignToConversationData, LabelsAssignToConversationErrors, LabelsAssignToConversationResponses, LabelsCreateData, LabelsCreateErrors, LabelsCreateResponses, LabelsDeleteData, LabelsDeleteErrors, LabelsDeleteResponses, LabelsListData, LabelsListErrors, LabelsListForConversationData, LabelsListForConversationErrors, LabelsListForConversationResponses, LabelsListResponses, LabelsRemoveFromConversationData, LabelsRemoveFromConversationErrors, LabelsRemoveFromConversationResponses, LinksGetData, LinksGetErrors, LinksGetResponses, LinksListData, LinksListErrors, LinksListResponses, LinksSetDefaultData, LinksSetDefaultErrors, LinksSetDefaultResponses, LinksStatusData, LinksStatusErrors, LinksStatusResponses, LookupsCreatePinterestBoardData, LookupsCreatePinterestBoardErrors, LookupsCreatePinterestBoardResponses, LookupsCreateYouTubePlaylistData, LookupsCreateYouTubePlaylistErrors, LookupsCreateYouTubePlaylistResponses, LookupsListData, LookupsListErrors, LookupsListResponses, LookupsRunData, LookupsRunErrors, LookupsRunResponses, LookupsTiktokCreatorData, LookupsTiktokCreatorErrors, LookupsTiktokCreatorResponses, MediaCompleteData, MediaCompleteErrors, MediaCompleteResponses, MediaCreateData, MediaCreateErrors, MediaCreateResponses, MediaDeleteData, MediaDeleteErrors, MediaDeleteResponses, MediaDescribeData, MediaDescribeErrors, MediaDescribeResponses, MediaGetData, MediaGetErrors, MediaGetResponses, MediaImportData, MediaImportErrors, MediaImportResponses, MediaListData, MediaListErrors, MediaListResponses, MediaPrepareData, MediaPrepareErrors, MediaPrepareResponses, MediaUploadData, MediaUploadErrors, MediaUploadResponses, MentionsListData, MentionsListErrors, MentionsListResponses, MentionsReplyData, MentionsReplyErrors, MentionsReplyResponses, MessagesAcceptData, MessagesAcceptErrors, MessagesAcceptResponses, MessagesAddReactionData, MessagesAddReactionErrors, MessagesAddReactionResponses, MessagesConfirmData, MessagesConfirmErrors, MessagesConfirmResponses, MessagesCreateData, MessagesCreateErrors, MessagesCreateResponses, MessagesDeleteData, MessagesDeleteErrors, MessagesDeleteMessageData, MessagesDeleteMessageErrors, MessagesDeleteMessageResponses, MessagesDeleteResponses, MessagesEditMessageData, MessagesEditMessageErrors, MessagesEditMessageResponses, MessagesGetAttachmentData, MessagesGetAttachmentErrors, MessagesGetAttachmentResponses, MessagesGetData, MessagesGetErrors, MessagesGetResponses, MessagesListData, MessagesListErrors, MessagesListMessagesData, MessagesListMessagesErrors, MessagesListMessagesResponses, MessagesListResponses, MessagesMarkReadData, MessagesMarkReadErrors, MessagesMarkReadResponses, MessagesRemoveReactionData, MessagesRemoveReactionErrors, MessagesRemoveReactionResponses, MessagesSearchData, MessagesSearchErrors, MessagesSearchResponses, MessagesSendData, MessagesSendErrors, MessagesSendResponses, MessagesThreadControlData, MessagesThreadControlErrors, MessagesThreadControlResponses, MessagesTypingData, MessagesTypingErrors, MessagesTypingResponses, MessagesUnreadCountData, MessagesUnreadCountErrors, MessagesUnreadCountResponses, MessagesUpdateData, MessagesUpdateErrors, MessagesUpdateResponses, OauthAppsCreateData, OauthAppsCreateErrors, OauthAppsCreateResponses, OauthAppsGetData, OauthAppsGetErrors, OauthAppsGetResponses, OauthAppsListData, OauthAppsListErrors, OauthAppsListResponses, OauthAppsRemoveData, OauthAppsRemoveErrors, OauthAppsRemoveResponses, OauthAppsUpdateData, OauthAppsUpdateErrors, OauthAppsUpdateResponses, PartnerWorkspacesCreateData, PartnerWorkspacesCreateErrors, PartnerWorkspacesCreateResponses, PartnerWorkspacesListData, PartnerWorkspacesListErrors, PartnerWorkspacesListResponses, PartnerWorkspacesRemoveData, PartnerWorkspacesRemoveErrors, PartnerWorkspacesRemoveResponses, PendingApprovalsListData, PendingApprovalsListErrors, PendingApprovalsListResponses, PostsApproveData, PostsApproveErrors, PostsApproveResponses, PostsBulkImportData, PostsBulkImportErrors, PostsBulkImportResponses, PostsCancelData, PostsCancelErrors, PostsCancelResponses, PostsConfirmTargetData, PostsConfirmTargetErrors, PostsConfirmTargetResponses, PostsCopyData, PostsCopyErrors, PostsCopyResponses, PostsCreateData, PostsCreateErrors, PostsCreateResponses, PostsDeleteData, PostsDeleteErrors, PostsDeleteResponses, PostsDropTargetData, PostsDropTargetErrors, PostsDropTargetResponses, PostsEditData, PostsEditErrors, PostsEditLiveData, PostsEditLiveErrors, PostsEditLiveResponses, PostsEditResponses, PostsGetBulkImportData, PostsGetBulkImportErrors, PostsGetBulkImportResponses, PostsGetData, PostsGetErrors, PostsGetResponses, PostsListData, PostsListErrors, PostsListResponses, PostsPinTargetData, PostsPinTargetErrors, PostsPinTargetResponses, PostsRejectData, PostsRejectErrors, PostsRejectResponses, PostsRetryData, PostsRetryErrors, PostsRetryResponses, PostsRetryTargetData, PostsRetryTargetErrors, PostsRetryTargetResponses, PostsScheduleData, PostsScheduleErrors, PostsScheduleResponses, PostsSendData, PostsSendErrors, PostsSendResponses, PostsSetCommentsEnabledData, PostsSetCommentsEnabledErrors, PostsSetCommentsEnabledResponses, PostsTagData, PostsTagErrors, PostsTagResponses, PostsTagsData, PostsTagsErrors, PostsTagsResponses, PostsUnpinTargetData, PostsUnpinTargetErrors, PostsUnpinTargetResponses, PostsUnpublishData, PostsUnpublishErrors, PostsUnpublishResponses, PostsUnscheduleData, PostsUnscheduleErrors, PostsUnscheduleResponses, PostsUpdateTargetMetadataData, PostsUpdateTargetMetadataErrors, PostsUpdateTargetMetadataResponses, QueuesCreateData, QueuesCreateErrors, QueuesCreateResponses, QueuesGetData, QueuesGetErrors, QueuesGetResponses, QueuesListData, QueuesListErrors, QueuesListResponses, QueuesNextSlotData, QueuesNextSlotErrors, QueuesNextSlotResponses, QueuesPreviewData, QueuesPreviewErrors, QueuesPreviewResponses, QueuesRemoveData, QueuesRemoveErrors, QueuesRemoveResponses, QueuesReplaceData, QueuesReplaceErrors, QueuesReplaceResponses, QueuesReshuffleData, QueuesReshuffleErrors, QueuesReshuffleResponses, RecyclingCreateData, RecyclingCreateErrors, RecyclingCreateResponses, RecyclingGetData, RecyclingGetErrors, RecyclingGetResponses, RecyclingListData, RecyclingListErrors, RecyclingListResponses, RecyclingPauseData, RecyclingPauseErrors, RecyclingPauseResponses, RecyclingResumeData, RecyclingResumeErrors, RecyclingResumeResponses, RecyclingStopData, RecyclingStopErrors, RecyclingStopResponses, RecyclingUpdateData, RecyclingUpdateErrors, RecyclingUpdateResponses, ReviewsArchiveData, ReviewsArchiveErrors, ReviewsArchiveResponses, ReviewsDeleteReplyData, ReviewsDeleteReplyErrors, ReviewsDeleteReplyResponses, ReviewsGetData, ReviewsGetErrors, ReviewsGetResponses, ReviewsListData, ReviewsListErrors, ReviewsListResponses, ReviewsReopenData, ReviewsReopenErrors, ReviewsReopenResponses, ReviewsReplyData, ReviewsReplyErrors, ReviewsReplyResponses, SequencesActivateData, SequencesActivateErrors, SequencesActivateResponses, SequencesCreateData, SequencesCreateErrors, SequencesCreateResponses, SequencesEnrollData, SequencesEnrollErrors, SequencesEnrollResponses, SequencesGetData, SequencesGetErrors, SequencesGetResponses, SequencesListData, SequencesListEnrollmentsData, SequencesListEnrollmentsErrors, SequencesListEnrollmentsResponses, SequencesListErrors, SequencesListResponses, SequencesPauseData, SequencesPauseErrors, SequencesPauseResponses, SequencesRemoveData, SequencesRemoveErrors, SequencesRemoveResponses, SequencesUnenrollData, SequencesUnenrollErrors, SequencesUnenrollResponses, SequencesUpdateData, SequencesUpdateErrors, SequencesUpdateResponses, SignaturesCreateData, SignaturesCreateErrors, SignaturesCreateResponses, SignaturesGetData, SignaturesGetErrors, SignaturesGetResponses, SignaturesListData, SignaturesListErrors, SignaturesListResponses, SignaturesRemoveData, SignaturesRemoveErrors, SignaturesRemoveResponses, SignaturesReplaceData, SignaturesReplaceErrors, SignaturesReplaceResponses, SocialAccountsClearDefaultsData, SocialAccountsClearDefaultsErrors, SocialAccountsClearDefaultsResponses, SocialAccountsDisableData, SocialAccountsDisableErrors, SocialAccountsDisableResponses, SocialAccountsDisconnectData, SocialAccountsDisconnectErrors, SocialAccountsDisconnectResponses, SocialAccountsEnableData, SocialAccountsEnableErrors, SocialAccountsEnableResponses, SocialAccountSetsCreateData, SocialAccountSetsCreateErrors, SocialAccountSetsCreateResponses, SocialAccountSetsGetData, SocialAccountSetsGetErrors, SocialAccountSetsGetResponses, SocialAccountSetsListData, SocialAccountSetsListErrors, SocialAccountSetsListResponses, SocialAccountSetsRemoveData, SocialAccountSetsRemoveErrors, SocialAccountSetsRemoveResponses, SocialAccountSetsReplaceData, SocialAccountSetsReplaceErrors, SocialAccountSetsReplaceResponses, SocialAccountsGetData, SocialAccountsGetDefaultsData, SocialAccountsGetDefaultsErrors, SocialAccountsGetDefaultsResponses, SocialAccountsGetErrors, SocialAccountsGetResponses, SocialAccountsHealthData, SocialAccountsHealthErrors, SocialAccountsHealthResponses, SocialAccountsHealthSummaryData, SocialAccountsHealthSummaryErrors, SocialAccountsHealthSummaryResponses, SocialAccountsListData, SocialAccountsListErrors, SocialAccountsListPostsData, SocialAccountsListPostsErrors, SocialAccountsListPostsResponses, SocialAccountsListResponses, SocialAccountsRenameData, SocialAccountsRenameErrors, SocialAccountsRenameResponses, SocialAccountsSetDefaultsData, SocialAccountsSetDefaultsErrors, SocialAccountsSetDefaultsResponses, SocialAccountsSetMessagesData, SocialAccountsSetMessagesErrors, SocialAccountsSetMessagesResponses, TagsCreateData, TagsCreateErrors, TagsCreateResponses, TagsGetData, TagsGetErrors, TagsGetResponses, TagsListData, TagsListErrors, TagsListResponses, TagsRemoveData, TagsRemoveErrors, TagsRemoveResponses, TagsReplaceData, TagsReplaceErrors, TagsReplaceResponses, TrackingTagsCreateTrackingTagData, TrackingTagsCreateTrackingTagErrors, TrackingTagsCreateTrackingTagResponses, TrackingTagsGetTrackingTagDiagnosticsData, TrackingTagsGetTrackingTagDiagnosticsErrors, TrackingTagsGetTrackingTagDiagnosticsResponses, TrackingTagsGetTrackingTagEventsData, TrackingTagsGetTrackingTagEventsErrors, TrackingTagsGetTrackingTagEventsResponses, TrackingTagsGetTrackingTagStatsData, TrackingTagsGetTrackingTagStatsErrors, TrackingTagsGetTrackingTagStatsResponses, TrackingTagsListTrackingTagsData, TrackingTagsListTrackingTagsErrors, TrackingTagsListTrackingTagsResponses, TrackingTagsUpdateTrackingTagData, TrackingTagsUpdateTrackingTagErrors, TrackingTagsUpdateTrackingTagResponses, UsageGetData, UsageGetErrors, UsageGetResponses, ValidateMediaData, ValidateMediaErrors, ValidateMediaResponses, ValidatePostData, ValidatePostErrors, ValidatePostLengthData, ValidatePostLengthErrors, ValidatePostLengthResponses, ValidatePostResponses, WebhooksCreateData, WebhooksCreateErrors, WebhooksCreateResponses, WebhooksDeleteData, WebhooksDeleteErrors, WebhooksDeleteResponses, WebhooksEventTypesData, WebhooksEventTypesErrors, WebhooksEventTypesResponses, WebhooksGetData, WebhooksGetErrors, WebhooksGetResponses, WebhooksListData, WebhooksListErrors, WebhooksListResponses, WebhooksRotateSecretData, WebhooksRotateSecretErrors, WebhooksRotateSecretResponses, WebhooksTestData, WebhooksTestErrors, WebhooksTestResponses, WebhooksUpdateData, WebhooksUpdateErrors, WebhooksUpdateResponses, WorkflowsActivateData, WorkflowsActivateErrors, WorkflowsActivateResponses, WorkflowsCreateData, WorkflowsCreateErrors, WorkflowsCreateResponses, WorkflowsDuplicateData, WorkflowsDuplicateErrors, WorkflowsDuplicateResponses, WorkflowsGetData, WorkflowsGetErrors, WorkflowsGetResponses, WorkflowsGetVersionData, WorkflowsGetVersionErrors, WorkflowsGetVersionResponses, WorkflowsListData, WorkflowsListErrors, WorkflowsListExecutionEventsData, WorkflowsListExecutionEventsErrors, WorkflowsListExecutionEventsResponses, WorkflowsListExecutionsData, WorkflowsListExecutionsErrors, WorkflowsListExecutionsResponses, WorkflowsListResponses, WorkflowsListVersionsData, WorkflowsListVersionsErrors, WorkflowsListVersionsResponses, WorkflowsPauseData, WorkflowsPauseErrors, WorkflowsPauseResponses, WorkflowsRemoveData, WorkflowsRemoveErrors, WorkflowsRemoveResponses, WorkflowsRestoreVersionData, WorkflowsRestoreVersionErrors, WorkflowsRestoreVersionResponses, WorkflowsRunTestData, WorkflowsRunTestErrors, WorkflowsRunTestResponses, WorkflowsTriggerData, WorkflowsTriggerErrors, WorkflowsTriggerResponses, WorkflowsUpdateData, WorkflowsUpdateErrors, WorkflowsUpdateResponses, WorkspaceGetData, WorkspaceGetErrors, WorkspaceGetResponses, WorkspaceMembersData, WorkspaceMembersErrors, WorkspaceMembersResponses } from './types.gen.ts';
export type Options<TData extends TDataShape = TDataShape, ThrowOnError extends boolean = boolean, TResponse = unknown> = Options2<TData, ThrowOnError, TResponse> & {
    /**
     * You can provide a client instance returned by `createClient()` instead of
     * individual options. This might be also useful if you want to implement a
     * custom client.
     */
    client?: Client;
    /**
     * You can pass arbitrary values through the `meta` object. This can be
     * used to access values that aren't defined as part of the SDK function.
     */
    meta?: keyof ClientMeta extends never ? Record<string, unknown> : ClientMeta;
};
declare class HeyApiClient {
    protected client: Client;
    constructor(args?: {
        client?: Client;
    });
}
declare class HeyApiRegistry<T> {
    private readonly defaultKey;
    private readonly instances;
    get(key?: string): T;
    set(value: T, key?: string): void;
}
export declare class Workspace extends HeyApiClient {
    /**
     * Get the workspace
     *
     * Answers the workspace the request acts in: the one its `Peal-Workspace` header names, else the API key's own. Needs member:read, which every role holds.
     */
    get<ThrowOnError extends boolean = false>(options?: Options<WorkspaceGetData, ThrowOnError>): RequestResult<WorkspaceGetResponses, WorkspaceGetErrors, ThrowOnError>;
    /**
     * List the members
     *
     * Lists the workspace's members, each user id with their role. Needs member:read, which every role holds.
     */
    members<ThrowOnError extends boolean = false>(options?: Options<WorkspaceMembersData, ThrowOnError>): RequestResult<WorkspaceMembersResponses, WorkspaceMembersErrors, ThrowOnError>;
}
export declare class PartnerWorkspaces extends HeyApiClient {
    /**
     * List customer workspaces
     *
     * Lists customer workspaces owned by the partner key's account, sorted by id, with cursor pagination (`cursor`, `limit` 1–100, default 50). Each item holds its Peal `id`, your `externalId`, and its display `name`. Requires a partner key with `workspaces:read`.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<PartnerWorkspacesListData, ThrowOnError>): RequestResult<PartnerWorkspacesListResponses, PartnerWorkspacesListErrors, ThrowOnError>;
    /**
     * Create a customer workspace
     *
     * Creates an isolated customer workspace billed under the partner's home workspace plan. Pass the returned `id` as `Peal-Workspace` on subsequent API calls. Requires a partner key with `workspaces:write`.
     */
    create<ThrowOnError extends boolean = false>(options: Options<PartnerWorkspacesCreateData, ThrowOnError>): RequestResult<PartnerWorkspacesCreateResponses, PartnerWorkspacesCreateErrors, ThrowOnError>;
    /**
     * Offboard a customer workspace
     *
     * Detaches and erases a customer workspace owned by the partner account (scheduled posts, connected social accounts, media, and webhooks). Requires a partner key with `workspaces:delete`.
     */
    remove<ThrowOnError extends boolean = false>(options: Options<PartnerWorkspacesRemoveData, ThrowOnError>): RequestResult<PartnerWorkspacesRemoveResponses, PartnerWorkspacesRemoveErrors, ThrowOnError>;
}
export declare class SocialAccounts extends HeyApiClient {
    /**
     * List the social accounts
     *
     * Lists the workspace's social accounts, by id, 50 a page unless `limit` says otherwise. Needs social-accounts:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<SocialAccountsListData, ThrowOnError>): RequestResult<SocialAccountsListResponses, SocialAccountsListErrors, ThrowOnError>;
    /**
     * Get health of all social accounts
     *
     * Reports token validity, expiry, automatic renewal status, granted and missing publishing scopes, and reconnect reasons for every social account in the workspace without exposing any tokens or secrets. Needs social-accounts:read.
     */
    healthSummary<ThrowOnError extends boolean = false>(options?: Options<SocialAccountsHealthSummaryData, ThrowOnError>): RequestResult<SocialAccountsHealthSummaryResponses, SocialAccountsHealthSummaryErrors, ThrowOnError>;
    /**
     * Disconnect a social account
     *
     * Disconnects a social account from the workspace: its token is deleted and it leaves the plan. Connecting the same account later makes a new social account. Needs social-accounts:connect.
     */
    disconnect<ThrowOnError extends boolean = false>(options: Options<SocialAccountsDisconnectData, ThrowOnError>): RequestResult<SocialAccountsDisconnectResponses, SocialAccountsDisconnectErrors, ThrowOnError>;
    /**
     * Get a social account
     *
     * Answers one social account: its platform, handle and picture, the name the workspace gave it, where it stands, the permissions the platform granted and when its token runs out. Never a token. Needs social-accounts:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<SocialAccountsGetData, ThrowOnError>): RequestResult<SocialAccountsGetResponses, SocialAccountsGetErrors, ThrowOnError>;
    /**
     * Rename a social account
     *
     * Gives a social account the name the workspace calls it by, shown beside the platform's handle and never sent anywhere; null takes it back. Needs social-accounts:connect.
     */
    rename<ThrowOnError extends boolean = false>(options: Options<SocialAccountsRenameData, ThrowOnError>): RequestResult<SocialAccountsRenameResponses, SocialAccountsRenameErrors, ThrowOnError>;
    /**
     * Turn a social account off
     *
     * Turns a social account off: nothing is posted, read or warned about through it until it is turned back on, and it still counts in the plan. One already off changes nothing. Needs social-accounts:connect.
     */
    disable<ThrowOnError extends boolean = false>(options: Options<SocialAccountsDisableData, ThrowOnError>): RequestResult<SocialAccountsDisableResponses, SocialAccountsDisableErrors, ThrowOnError>;
    /**
     * Turn a social account back on
     *
     * Turns a social account that was turned off back on. One whose token stopped working meanwhile then asks to be reconnected. Needs social-accounts:connect.
     */
    enable<ThrowOnError extends boolean = false>(options: Options<SocialAccountsEnableData, ThrowOnError>): RequestResult<SocialAccountsEnableResponses, SocialAccountsEnableErrors, ThrowOnError>;
    /**
     * Get a social account's health
     *
     * Reports token validity, expiry, automatic renewal status, granted and missing publishing scopes, and reconnect reason for one social account without exposing any tokens or secrets. Needs social-accounts:read.
     */
    health<ThrowOnError extends boolean = false>(options: Options<SocialAccountsHealthData, ThrowOnError>): RequestResult<SocialAccountsHealthResponses, SocialAccountsHealthErrors, ThrowOnError>;
    /**
     * List recent posts published on the platform
     *
     * Reads recent posts published directly on the connected platform account (whether published through Peal or directly on the platform), for external-post commenting, analytics, and boosting. Supported on Mastodon, Bluesky, Instagram, Facebook, Threads, YouTube, and Pinterest. Needs social-accounts:read.
     */
    listPosts<ThrowOnError extends boolean = false>(options: Options<SocialAccountsListPostsData, ThrowOnError>): RequestResult<SocialAccountsListPostsResponses, SocialAccountsListPostsErrors, ThrowOnError>;
    /**
     * Clear a social account's default options
     *
     * Removes any default platform options saved for this social account. Clearing an account that has no saved defaults succeeds without changes. Needs post:update.
     */
    clearDefaults<ThrowOnError extends boolean = false>(options: Options<SocialAccountsClearDefaultsData, ThrowOnError>): RequestResult<SocialAccountsClearDefaultsResponses, SocialAccountsClearDefaultsErrors, ThrowOnError>;
    /**
     * Get a social account's default options
     *
     * Answers the default platform options saved for new posts on this social account, or `options: null` when none are saved. Needs post:read.
     */
    getDefaults<ThrowOnError extends boolean = false>(options: Options<SocialAccountsGetDefaultsData, ThrowOnError>): RequestResult<SocialAccountsGetDefaultsResponses, SocialAccountsGetDefaultsErrors, ThrowOnError>;
    /**
     * Set a social account's default options
     *
     * Saves platform-specific default options for new posts on this social account, replacing any previously saved defaults. Options must belong to the account's platform and may not reference media library files. Needs post:update.
     */
    setDefaults<ThrowOnError extends boolean = false>(options: Options<SocialAccountsSetDefaultsData, ThrowOnError>): RequestResult<SocialAccountsSetDefaultsResponses, SocialAccountsSetDefaultsErrors, ThrowOnError>;
    /**
     * Turn direct messages on or off for a social account
     *
     * Turns direct message reading and sending on (`enabled: true`) or off (`enabled: false`, immediately forgetting stored conversations) for a connected social account. Requires a human session (`messages:manage`).
     */
    setMessages<ThrowOnError extends boolean = false>(options: Options<SocialAccountsSetMessagesData, ThrowOnError>): RequestResult<SocialAccountsSetMessagesResponses, SocialAccountsSetMessagesErrors, ThrowOnError>;
}
export declare class Lookups extends HeyApiClient {
    /**
     * List a social account's lookups
     *
     * Lists the lookups a social account has: what its platform tells about the account that a post's options refer to, such as the boards a Pinterest Pin is saved to or the categories a YouTube video is filed under. Each says the input it takes and the options it fills. Empty for a platform without lookups. Needs social-accounts:read.
     */
    list<ThrowOnError extends boolean = false>(options: Options<LookupsListData, ThrowOnError>): RequestResult<LookupsListResponses, LookupsListErrors, ThrowOnError>;
    /**
     * Run a social account's lookup
     *
     * Runs one of a social account's lookups: asks the platform now, with the account's token, and answers a page of items tagged by the lookup's name. It changes nothing, on Peal or on the platform. A paged lookup names the next page in `nextCursor`, to send back as `cursor`. A name the account's platform does not have is LookupNotFound; an input the lookup does not take, LookupInputInvalid; an account turned off or to reconnect, SocialAccountCannotPost; a platform that did not answer, PlatformUnreachable, and one that asked to slow down, PlatformRateLimited. Needs post:create.
     */
    run<ThrowOnError extends boolean = false>(options: Options<LookupsRunData, ThrowOnError>): RequestResult<LookupsRunResponses, LookupsRunErrors, ThrowOnError>;
    /**
     * Read a TikTok creator's settings
     *
     * Reads a TikTok social account's creator from TikTok: their nickname, the audiences the account offers, the interactions they turned off and the longest video they may post, or why they cannot post now. TikTok asks a client to show them before a post. A social account that is not TikTok's is SocialAccountNotFound. Needs post:create.
     */
    tiktokCreator<ThrowOnError extends boolean = false>(options: Options<LookupsTiktokCreatorData, ThrowOnError>): RequestResult<LookupsTiktokCreatorResponses, LookupsTiktokCreatorErrors, ThrowOnError>;
    /**
     * Create a YouTube playlist
     *
     * Creates a new playlist on a connected YouTube channel so videos can be filed under it. A social account that is not YouTube's is SocialAccountNotFound. Requires a YouTube token with playlist write permission (`youtube.force-ssl` or `youtube`). Needs post:create. The SDK does not send this request again by itself after a timeout or a `5xx`: the platform may have created it before the failure, and sending it again could create a second one. Read what is there before you send it again.
     */
    createYouTubePlaylist<ThrowOnError extends boolean = false>(options: Options<LookupsCreateYouTubePlaylistData, ThrowOnError>): RequestResult<LookupsCreateYouTubePlaylistResponses, LookupsCreateYouTubePlaylistErrors, ThrowOnError>;
    /**
     * Create a Pinterest board
     *
     * Creates a new board on a connected Pinterest account so Pins can be saved to it. A social account that is not Pinterest's is SocialAccountNotFound. Needs post:create. The SDK does not send this request again by itself after a timeout or a `5xx`: the platform may have created it before the failure, and sending it again could create a second one. Read what is there before you send it again.
     */
    createPinterestBoard<ThrowOnError extends boolean = false>(options: Options<LookupsCreatePinterestBoardData, ThrowOnError>): RequestResult<LookupsCreatePinterestBoardResponses, LookupsCreatePinterestBoardErrors, ThrowOnError>;
}
export declare class Connect extends HeyApiClient {
    /**
     * List connectable platforms and capabilities
     *
     * Lists every platform configured on this server, how it signs in (`oauth` or `secret`), its login modes, and which publishing and live-change capabilities it supports. Needs social-accounts:read.
     */
    platforms<ThrowOnError extends boolean = false>(options?: Options<ConnectPlatformsData, ThrowOnError>): RequestResult<ConnectPlatformsResponses, ConnectPlatformsErrors, ThrowOnError>;
    /**
     * Start a programmatic OAuth connection
     *
     * Starts an OAuth sign-in for a platform and returns the platform authorization URL and exact `redirectUri` without requiring the Peal dashboard. Supports custom `redirectUrl`, custom `scopes`, reconnecting an existing account via `reconnectAccountId`, and bring-your-own OAuth app credentials via `oauthAppId`. Needs social-accounts:connect. Sent again under the same `Idempotency-Key`, it runs again rather than give back its first answer. Its answer's address holds the sign-in's state, which works once.
     */
    start<ThrowOnError extends boolean = false>(options: Options<ConnectStartData, ThrowOnError>): RequestResult<ConnectStartResponses, ConnectStartErrors, ThrowOnError>;
    /**
     * Complete a programmatic OAuth callback
     *
     * Exchanges the `state` and `code` received at your OAuth callback URL and connects the account(s) to the workspace, or returns a `choose` list when multiple pages/accounts were authorized. Needs social-accounts:connect. Sent again under the same `Idempotency-Key`, it runs again rather than give back its first answer. Its answer may hold a selection token, which works once.
     */
    callback<ThrowOnError extends boolean = false>(options: Options<ConnectCallbackData, ThrowOnError>): RequestResult<ConnectCallbackResponses, ConnectCallbackErrors, ThrowOnError>;
    /**
     * Read pending accounts for a headless connect selection
     *
     * Returns the selectable pages or accounts for a `selection` token returned after a headless brokered OAuth redirect (`returnUrl` + `headless: true`). Scoped strictly to the workspace that started the connection. Submit the user's pick to `POST /api/v1/connect/{platform}/accounts`. Needs social-accounts:connect.
     */
    getSelection<ThrowOnError extends boolean = false>(options: Options<ConnectGetSelectionData, ThrowOnError>): RequestResult<ConnectGetSelectionResponses, ConnectGetSelectionErrors, ThrowOnError>;
    /**
     * Select accounts from a multi-account OAuth sign-in
     *
     * Connects the platform account ids chosen from a `choose` outcome returned by `POST /api/v1/connect/{platform}/callback`. Needs social-accounts:connect. Sent again under the same `Idempotency-Key`, it runs again rather than give back its first answer. Its answer may hold a selection token, which works once.
     */
    choose<ThrowOnError extends boolean = false>(options: Options<ConnectChooseData, ThrowOnError>): RequestResult<ConnectChooseResponses, ConnectChooseErrors, ThrowOnError>;
    /**
     * Connect a secret-based platform account
     *
     * Connects a platform that authenticates with a secret (such as a Bluesky app password, Telegram bot token, or Discord webhook URL) directly through the API. Rate-limited per workspace per hour. Needs social-accounts:connect. Sent again under the same `Idempotency-Key`, it runs again rather than give back its first answer. Its answer may hold a selection token, which works once.
     */
    secret<ThrowOnError extends boolean = false>(options: Options<ConnectSecretData, ThrowOnError>): RequestResult<ConnectSecretResponses, ConnectSecretErrors, ThrowOnError>;
}
export declare class OauthApps extends HeyApiClient {
    /**
     * List custom OAuth applications
     *
     * Lists the workspace's bring-your-own OAuth applications (metadata only; client secrets are encrypted at rest and never returned). Needs social-accounts:connect.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<OauthAppsListData, ThrowOnError>): RequestResult<OauthAppsListResponses, OauthAppsListErrors, ThrowOnError>;
    /**
     * Register a custom OAuth application
     *
     * Registers bring-your-own OAuth app credentials for multi-tenant white-label connections. The client secret is encrypted with workspace-scoped authenticated encryption and never returned. Pass the returned `id` as `oauthAppId` to `POST /api/v1/connect/{platform}`. Needs social-accounts:connect.
     */
    create<ThrowOnError extends boolean = false>(options: Options<OauthAppsCreateData, ThrowOnError>): RequestResult<OauthAppsCreateResponses, OauthAppsCreateErrors, ThrowOnError>;
    /**
     * Delete a custom OAuth application
     *
     * Removes a custom OAuth application from the workspace. Already-connected accounts keep their current access tokens until renewal. Needs social-accounts:connect.
     */
    remove<ThrowOnError extends boolean = false>(options: Options<OauthAppsRemoveData, ThrowOnError>): RequestResult<OauthAppsRemoveResponses, OauthAppsRemoveErrors, ThrowOnError>;
    /**
     * Get a custom OAuth application
     *
     * Returns metadata for one custom OAuth application in the workspace without exposing its client secret. Needs social-accounts:connect.
     */
    get<ThrowOnError extends boolean = false>(options: Options<OauthAppsGetData, ThrowOnError>): RequestResult<OauthAppsGetResponses, OauthAppsGetErrors, ThrowOnError>;
    /**
     * Update a custom OAuth application
     *
     * Updates a custom OAuth application's name, client ID, rotated client secret, default redirect URI, or default scopes. Needs social-accounts:connect.
     */
    update<ThrowOnError extends boolean = false>(options: Options<OauthAppsUpdateData, ThrowOnError>): RequestResult<OauthAppsUpdateResponses, OauthAppsUpdateErrors, ThrowOnError>;
}
export declare class ConnectLinks extends HeyApiClient {
    /**
     * List the connect links
     *
     * Lists the workspace's connect links waiting to be used, oldest first: 100 at most, in one page. Never their address. Needs social-accounts:connect.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<ConnectLinksListData, ThrowOnError>): RequestResult<ConnectLinksListResponses, ConnectLinksListErrors, ThrowOnError>;
    /**
     * Create a connect link
     *
     * Makes a connect link: whoever holds its address connects an account of each platform named to the workspace, or connects one social account again, without a Peal account of their own. The address is answered once. A workspace has 100 links waiting at most. Needs social-accounts:connect. Sent again under the same `Idempotency-Key`, it runs again rather than give back its first answer. Its answer's address holds the link's token, which Peal never keeps; the same key draws the same address again.
     */
    create<ThrowOnError extends boolean = false>(options: Options<ConnectLinksCreateData, ThrowOnError>): RequestResult<ConnectLinksCreateResponses, ConnectLinksCreateErrors, ThrowOnError>;
    /**
     * Revoke a connect link
     *
     * Takes a connect link back, so its address connects nothing more. One used up, run out or revoked already changes nothing. Needs social-accounts:connect.
     */
    revoke<ThrowOnError extends boolean = false>(options: Options<ConnectLinksRevokeData, ThrowOnError>): RequestResult<ConnectLinksRevokeResponses, ConnectLinksRevokeErrors, ThrowOnError>;
    /**
     * Get a connect link
     *
     * Answers where a connect link stands, the platforms it waits on and those done, and the social accounts it connected. Never its token. Needs social-accounts:connect.
     */
    get<ThrowOnError extends boolean = false>(options: Options<ConnectLinksGetData, ThrowOnError>): RequestResult<ConnectLinksGetResponses, ConnectLinksGetErrors, ThrowOnError>;
}
export declare class Media extends HeyApiClient {
    /**
     * List the media
     *
     * Lists the workspace's files, newest first, 30 a page unless `limit` says otherwise, of one `status` or all. A file that expired or was deleted is not listed. Needs media:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<MediaListData, ThrowOnError>): RequestResult<MediaListResponses, MediaListErrors, ThrowOnError>;
    /**
     * Create a file
     *
     * Declares a file before sending it: its content type, its exact size, its name and its description. Answers the file, `pending`, and the signed requests that send its bytes straight to the bucket: send each as it is, then complete the upload. Needs media:upload. Sent again under the same `Idempotency-Key`, it runs again rather than give back its first answer. Its answer holds signed upload addresses that expire; the same key answers the same file with new ones.
     */
    create<ThrowOnError extends boolean = false>(options: Options<MediaCreateData, ThrowOnError>): RequestResult<MediaCreateResponses, MediaCreateErrors, ThrowOnError>;
    /**
     * Import a file from an address
     *
     * Fetches a file from its public HTTPS address and stores it as the workspace's, as an upload would: answers the file, `uploaded` while it is probed, then `ready`. The type is the one the address answers with; a file larger than its kind takes is refused before it is stored. Needs media:upload.
     */
    import<ThrowOnError extends boolean = false>(options: Options<MediaImportData, ThrowOnError>): RequestResult<MediaImportResponses, MediaImportErrors, ThrowOnError>;
    /**
     * Delete a file
     *
     * Deletes a file and its bytes. Refused while a post scheduled or publishing shows it; drafts that show it lose it. Needs media:delete.
     */
    delete<ThrowOnError extends boolean = false>(options: Options<MediaDeleteData, ThrowOnError>): RequestResult<MediaDeleteResponses, MediaDeleteErrors, ThrowOnError>;
    /**
     * Get a file
     *
     * Answers one file: its status, type, size, name, description, what the probe read, and the posts on their way with it. Read it again after completing an upload until it is `ready`. Needs media:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<MediaGetData, ThrowOnError>): RequestResult<MediaGetResponses, MediaGetErrors, ThrowOnError>;
    /**
     * Describe a file
     *
     * Sets the text platforms attach to a file for people who cannot see it, at most 2000 characters. Empty text clears it. Needs media:upload.
     */
    describe<ThrowOnError extends boolean = false>(options: Options<MediaDescribeData, ThrowOnError>): RequestResult<MediaDescribeResponses, MediaDescribeErrors, ThrowOnError>;
    /**
     * Sign a file's upload again
     *
     * Signs fresh requests that send a pending file's bytes to the bucket, when those answered at its creation ran out. Needs media:upload.
     */
    upload<ThrowOnError extends boolean = false>(options: Options<MediaUploadData, ThrowOnError>): RequestResult<MediaUploadResponses, MediaUploadErrors, ThrowOnError>;
    /**
     * Complete an upload
     *
     * Says the file's bytes are sent. Peal checks the bucket holds the declared size and type, then probes the file: read it until it is `ready`. Safe to send again. Needs media:upload.
     */
    complete<ThrowOnError extends boolean = false>(options: Options<MediaCompleteData, ThrowOnError>): RequestResult<MediaCompleteResponses, MediaCompleteErrors, ThrowOnError>;
    /**
     * Prepare a file for target platforms
     *
     * Checks whether an uploaded file is probed and compatible with each requested platform's format, size, resolution, aspect-ratio, and duration rules, optionally waiting for in-flight probing to finish. Reports per-platform readiness and whether transcoding or resizing is required. Needs media:read.
     */
    prepare<ThrowOnError extends boolean = false>(options: Options<MediaPrepareData, ThrowOnError>): RequestResult<MediaPrepareResponses, MediaPrepareErrors, ThrowOnError>;
}
export declare class Posts extends HeyApiClient {
    /**
     * List the posts
     *
     * Lists the workspace's posts, newest first, 30 a page unless `limit` says otherwise, of one `status` or all. Read a post for its content and targets. Needs post:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<PostsListData, ThrowOnError>): RequestResult<PostsListResponses, PostsListErrors, ThrowOnError>;
    /**
     * Create a post
     *
     * Writes a post for some of the workspace's social accounts, one target each. Parts may reference uploaded `media` ids or inline public HTTPS URLs (in `media` or `mediaUrls`), which Peal imports and probes transparently. With a `schedule` it gets its time at once (`now` sends it), or waits for an approval where the workspace holds posts; without, it is a draft. Pass `recycling` alongside `schedule` to start an evergreen recycling rule in the same request. Send an `Idempotency-Key`: a retry then makes one post. Needs post:create, post:schedule to give it a time or recycle, and media:upload when importing inline URLs.
     */
    create<ThrowOnError extends boolean = false>(options: Options<PostsCreateData, ThrowOnError>): RequestResult<PostsCreateResponses, PostsCreateErrors, ThrowOnError>;
    /**
     * Bulk import posts from CSV
     *
     * Imports up to 100 posts from a CSV file under an idempotency key (from `importKey` or `Idempotency-Key`). Set `dryRun: true` to validate every row and detect intra-file duplicates without creating anything. Otherwise, every row is scheduled in order and its outcome is reported at `GET /api/v1/posts/bulk-import/{importId}`. Needs post:create. No answer is kept for an `Idempotency-Key` here. The import is known by its `importKey`, which the `Idempotency-Key` gives when the body has none.
     */
    bulkImport<ThrowOnError extends boolean = false>(options: Options<PostsBulkImportData, ThrowOnError>): RequestResult<PostsBulkImportResponses, PostsBulkImportErrors, ThrowOnError>;
    /**
     * Get bulk import progress
     *
     * Returns the status of a CSV bulk import and the per-row outcomes recorded so far (`sent` with `postId`, or `refused` with structured rejection details). `done` is true once every row has settled. Needs post:read.
     */
    getBulkImport<ThrowOnError extends boolean = false>(options: Options<PostsGetBulkImportData, ThrowOnError>): RequestResult<PostsGetBulkImportResponses, PostsGetBulkImportErrors, ThrowOnError>;
    /**
     * Delete a post
     *
     * Deletes a post from Peal only: what is live stays on the platforms. A post with a time is cancelled first. Needs post:delete.
     */
    delete<ThrowOnError extends boolean = false>(options: Options<PostsDeleteData, ThrowOnError>): RequestResult<PostsDeleteResponses, PostsDeleteErrors, ThrowOnError>;
    /**
     * Get a post
     *
     * Answers a post: what it says, its time, where it stands on each social account and what went live, and the approval it waits for. Needs post:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<PostsGetData, ThrowOnError>): RequestResult<PostsGetResponses, PostsGetErrors, ThrowOnError>;
    /**
     * Edit a post
     *
     * Replaces what a draft, scheduled, or pending-approval post says and the social accounts (and optional per-target schedules) it goes to. Provide `schedule` to reschedule atomically (pass `queueId: null` to detach from a queue), `schedule: null` to unschedule back to draft, or omit `schedule` to keep the current schedule. Posts already publishing, finished, or cancelled are refused. Needs post:update, plus post:schedule when changing or keeping a schedule, and media:upload when importing inline URLs.
     */
    edit<ThrowOnError extends boolean = false>(options: Options<PostsEditData, ThrowOnError>): RequestResult<PostsEditResponses, PostsEditErrors, ThrowOnError>;
    /**
     * Copy a post
     *
     * Makes a new draft from an existing post of the workspace, keeping its content, overrides, poll, and non-dropped social accounts with their options, without its schedule, approval, or tags. Send an `Idempotency-Key` so a retry makes one copy. Needs post:read and post:create.
     */
    copy<ThrowOnError extends boolean = false>(options: Options<PostsCopyData, ThrowOnError>): RequestResult<PostsCopyResponses, PostsCopyErrors, ThrowOnError>;
    /**
     * Schedule a post
     *
     * Gives a draft its time, or moves a post waiting for its time or for an approval: an instant, a wall-clock time, or a queue's next free time. Where the workspace holds posts, it waits for an approval instead. Needs post:schedule.
     */
    schedule<ThrowOnError extends boolean = false>(options: Options<PostsScheduleData, ThrowOnError>): RequestResult<PostsScheduleResponses, PostsScheduleErrors, ThrowOnError>;
    /**
     * Send a post now
     *
     * Sends a draft, or a post waiting for its time, now. Needs post:schedule.
     */
    send<ThrowOnError extends boolean = false>(options: Options<PostsSendData, ThrowOnError>): RequestResult<PostsSendResponses, PostsSendErrors, ThrowOnError>;
    /**
     * Unschedule a post
     *
     * Takes a post that waits for its time, or for an approval, back to draft: nothing sends it. Needs post:schedule.
     */
    unschedule<ThrowOnError extends boolean = false>(options: Options<PostsUnscheduleData, ThrowOnError>): RequestResult<PostsUnscheduleResponses, PostsUnscheduleErrors, ThrowOnError>;
    /**
     * Cancel a post
     *
     * Cancels a draft, a post waiting for its time or an approval, or what of a publishing post has not gone out. A call already made to a platform still ends. Needs post:schedule.
     */
    cancel<ThrowOnError extends boolean = false>(options: Options<PostsCancelData, ThrowOnError>): RequestResult<PostsCancelResponses, PostsCancelErrors, ThrowOnError>;
    /**
     * Get a post's tags
     *
     * Answers a post's tags, by id. Needs post:read.
     */
    tags<ThrowOnError extends boolean = false>(options: Options<PostsTagsData, ThrowOnError>): RequestResult<PostsTagsResponses, PostsTagsErrors, ThrowOnError>;
    /**
     * Tag a post
     *
     * Gives a post its tags, in place of those it had: 10 at most. An empty list takes them all off. Needs post:update.
     */
    tag<ThrowOnError extends boolean = false>(options: Options<PostsTagData, ThrowOnError>): RequestResult<PostsTagResponses, PostsTagErrors, ThrowOnError>;
    /**
     * Retry all retryable failed targets
     *
     * Sends every retryable failed target of a post again in one call, each in a new round from the part after its last live part. Unconfirmed targets are never retried blindly: inspect them on the platform and confirm or retry each target individually. Refuses with InvalidTransition when no target is a retryable failure. Needs post:schedule.
     */
    retry<ThrowOnError extends boolean = false>(options: Options<PostsRetryData, ThrowOnError>): RequestResult<PostsRetryResponses, PostsRetryErrors, ThrowOnError>;
    /**
     * Retry a target
     *
     * Sends a failed or unconfirmed target again, now, from the part after the last one live. Check an unconfirmed one on the platform first: it may be live. Needs post:schedule.
     */
    retryTarget<ThrowOnError extends boolean = false>(options: Options<PostsRetryTargetData, ThrowOnError>): RequestResult<PostsRetryTargetResponses, PostsRetryTargetErrors, ThrowOnError>;
    /**
     * Confirm a target
     *
     * Records what you found on the platform for an unconfirmed target: live, or not there. The post's result is revised. Needs post:schedule.
     */
    confirmTarget<ThrowOnError extends boolean = false>(options: Options<PostsConfirmTargetData, ThrowOnError>): RequestResult<PostsConfirmTargetResponses, PostsConfirmTargetErrors, ThrowOnError>;
    /**
     * Take a social account off a post
     *
     * Takes one target off a post that waits for its time or an approval: it goes out on the others. The last one is refused: cancel the post instead. Needs post:schedule.
     */
    dropTarget<ThrowOnError extends boolean = false>(options: Options<PostsDropTargetData, ThrowOnError>): RequestResult<PostsDropTargetResponses, PostsDropTargetErrors, ThrowOnError>;
    /**
     * Edit a live post
     *
     * Replaces the text of one part of a published post on one social account's platform, checked as scheduling checks it. The change goes out in the background: read the post to follow it. Needs post:publish.
     */
    editLive<ThrowOnError extends boolean = false>(options: Options<PostsEditLiveData, ThrowOnError>): RequestResult<PostsEditLiveResponses, PostsEditLiveErrors, ThrowOnError>;
    /**
     * Delete a live post from a platform
     *
     * Deletes a published post from one social account's platform, every part of it, the last first. A failed removal may be asked again. Needs post:publish.
     */
    unpublish<ThrowOnError extends boolean = false>(options: Options<PostsUnpublishData, ThrowOnError>): RequestResult<PostsUnpublishResponses, PostsUnpublishErrors, ThrowOnError>;
    /**
     * Unpin a live post
     *
     * Unpins a published post on one social account's platform where supported (Mastodon, Bluesky, Telegram, Slack). Runs through the durable change journal in the background: read the post to follow it. Needs post:publish.
     */
    unpinTarget<ThrowOnError extends boolean = false>(options: Options<PostsUnpinTargetData, ThrowOnError>): RequestResult<PostsUnpinTargetResponses, PostsUnpinTargetErrors, ThrowOnError>;
    /**
     * Pin a live post
     *
     * Pins a published post on one social account's platform where supported (Mastodon, Bluesky, Telegram, Slack). Runs through the durable change journal in the background: read the post to follow it. Platforms without pinning end the change with `notSupported`. Needs post:publish.
     */
    pinTarget<ThrowOnError extends boolean = false>(options: Options<PostsPinTargetData, ThrowOnError>): RequestResult<PostsPinTargetResponses, PostsPinTargetErrors, ThrowOnError>;
    /**
     * Toggle comments on a live post
     *
     * Enables or disables comments on a published post where supported (Instagram, Bluesky). Runs through the durable change journal in the background: read the post to follow it. Platforms without comment toggling end the change with `notSupported`. Needs post:publish.
     */
    setCommentsEnabled<ThrowOnError extends boolean = false>(options: Options<PostsSetCommentsEnabledData, ThrowOnError>): RequestResult<PostsSetCommentsEnabledResponses, PostsSetCommentsEnabledErrors, ThrowOnError>;
    /**
     * Update live post metadata
     *
     * Updates platform metadata on a published post where supported (YouTube title, description, tags, category, visibility, playlist, made-for-kids, embeddable, language; Pinterest title, description, board, board section, link). Runs through the durable change journal in the background. Needs post:publish.
     */
    updateTargetMetadata<ThrowOnError extends boolean = false>(options: Options<PostsUpdateTargetMetadataData, ThrowOnError>): RequestResult<PostsUpdateTargetMetadataResponses, PostsUpdateTargetMetadataErrors, ThrowOnError>;
    /**
     * Approve a post
     *
     * Approves a post that waits for an approval, naming the request and the subject hash its `approval` gave. It gets its time, or goes back to draft if its time passed meanwhile. An API key approves only what a member asked for in person. Needs post:approve.
     */
    approve<ThrowOnError extends boolean = false>(options: Options<PostsApproveData, ThrowOnError>): RequestResult<PostsApproveResponses, PostsApproveErrors, ThrowOnError>;
    /**
     * Send a post back for changes
     *
     * Sends a post that waits for an approval back to draft, naming the request and the subject hash its `approval` gave. Needs post:approve.
     */
    reject<ThrowOnError extends boolean = false>(options: Options<PostsRejectData, ThrowOnError>): RequestResult<PostsRejectResponses, PostsRejectErrors, ThrowOnError>;
}
export declare class Validate extends HeyApiClient {
    /**
     * Validate a post
     *
     * Checks a post with the same payload as creating a post, without creating, scheduling or claiming anything. Returns every problem at once: empty parts, unknown social accounts or media, per-target platform rule violations, schedule and queue slot status, duplicates within 23 hours, and whether it would await approval. Needs post:create.
     */
    post<ThrowOnError extends boolean = false>(options: Options<ValidatePostData, ThrowOnError>): RequestResult<ValidatePostResponses, ValidatePostErrors, ThrowOnError>;
    /**
     * Measure post length per platform
     *
     * Computes each platform's exact character count (including X weighted length, Threads emoji-byte count, Slack escaping, graphemes, code points, and UTF-16/UTF-8 units), remaining room, forbidden characters, and hashtag/mention/link counts. Needs post:read or post:create.
     */
    postLength<ThrowOnError extends boolean = false>(options: Options<ValidatePostLengthData, ThrowOnError>): RequestResult<ValidatePostLengthResponses, ValidatePostLengthErrors, ThrowOnError>;
    /**
     * Validate media fit per platform
     *
     * Checks whether a media file fits each platform's format, size, resolution, aspect-ratio, duration, and alt-text rules without storing anything. Provide `mediaId` (an uploaded workspace asset), `url` (a public HTTPS file to fetch and inspect), or inline `contentType` and `byteSize` with optional dimensions and duration. Needs post:read or post:create (and media:read when checking a `mediaId`).
     */
    media<ThrowOnError extends boolean = false>(options: Options<ValidateMediaData, ThrowOnError>): RequestResult<ValidateMediaResponses, ValidateMediaErrors, ThrowOnError>;
}
export declare class Approvals extends HeyApiClient {
    /**
     * Get the approval settings
     *
     * Answers which of the workspace's posts wait for an approval. Needs post:read.
     */
    get<ThrowOnError extends boolean = false>(options?: Options<ApprovalsGetData, ThrowOnError>): RequestResult<ApprovalsGetResponses, ApprovalsGetErrors, ThrowOnError>;
    /**
     * Set the approval settings
     *
     * Sets which of the workspace's posts wait for an approval before they get their time: `never`, those of contributors and applications, or `always`. Posts already waiting keep waiting. Needs organization:update.
     */
    set<ThrowOnError extends boolean = false>(options: Options<ApprovalsSetData, ThrowOnError>): RequestResult<ApprovalsSetResponses, ApprovalsSetErrors, ThrowOnError>;
}
export declare class PendingApprovals extends HeyApiClient {
    /**
     * List the posts waiting for an approval
     *
     * Lists the workspace's posts waiting for an approval, newest first, 30 a page unless `limit` says otherwise: the same as listing the posts with `status=pendingApproval`. Approve or reject each. Needs post:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<PendingApprovalsListData, ThrowOnError>): RequestResult<PendingApprovalsListResponses, PendingApprovalsListErrors, ThrowOnError>;
}
export declare class Queues extends HeyApiClient {
    /**
     * List the queues
     *
     * Lists the workspace's queues, oldest first: all of them, in one page. Needs post:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<QueuesListData, ThrowOnError>): RequestResult<QueuesListResponses, QueuesListErrors, ThrowOnError>;
    /**
     * Create a queue
     *
     * Saves a queue: the times of the week its posts go out at, in a time zone, for some social accounts. A post scheduled at its `nextSlot` takes its next free time. A workspace keeps 20. Needs post:update.
     */
    create<ThrowOnError extends boolean = false>(options: Options<QueuesCreateData, ThrowOnError>): RequestResult<QueuesCreateResponses, QueuesCreateErrors, ThrowOnError>;
    /**
     * Remove a queue
     *
     * Removes a queue. Posts it already served keep what they took. Needs post:update.
     */
    remove<ThrowOnError extends boolean = false>(options: Options<QueuesRemoveData, ThrowOnError>): RequestResult<QueuesRemoveResponses, QueuesRemoveErrors, ThrowOnError>;
    /**
     * Get a queue
     *
     * Answers one queue. Needs post:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<QueuesGetData, ThrowOnError>): RequestResult<QueuesGetResponses, QueuesGetErrors, ThrowOnError>;
    /**
     * Replace a queue
     *
     * Replaces what a queue holds. Posts it already served keep what they took. Needs post:update.
     */
    replace<ThrowOnError extends boolean = false>(options: Options<QueuesReplaceData, ThrowOnError>): RequestResult<QueuesReplaceResponses, QueuesReplaceErrors, ThrowOnError>;
    /**
     * Get a queue's next available slot
     *
     * Answers the next free UTC instant and wall-clock date/time in the queue's time zone without locking the slot. Fails with `queue_has_no_room` if the queue has no weekly times or every slot within a year is held. Needs post:read.
     */
    nextSlot<ThrowOnError extends boolean = false>(options: Options<QueuesNextSlotData, ThrowOnError>): RequestResult<QueuesNextSlotResponses, QueuesNextSlotErrors, ThrowOnError>;
    /**
     * Preview upcoming queue slots
     *
     * Lists the next `count` free slots (default 10, up to 100) and currently occupied future slots from the queue's timetable in its time zone, without locking any slot. Needs post:read.
     */
    preview<ThrowOnError extends boolean = false>(options: Options<QueuesPreviewData, ThrowOnError>): RequestResult<QueuesPreviewResponses, QueuesPreviewErrors, ThrowOnError>;
    /**
     * Reshuffle a queue
     *
     * Moves the queue's waiting posts (scheduled or pending approval) onto its current weekly timetable from now on, preserving their order; posts already on their target slot stay put. Answers how many posts moved and the updated queue. Needs post:schedule.
     */
    reshuffle<ThrowOnError extends boolean = false>(options: Options<QueuesReshuffleData, ThrowOnError>): RequestResult<QueuesReshuffleResponses, QueuesReshuffleErrors, ThrowOnError>;
}
export declare class Recycling extends HeyApiClient {
    /**
     * List recycling rules
     *
     * Lists the workspace's evergreen recycling rules. Omit `status` to list active and paused rules; pass `status=ended` or `status=all` to include ended rules. Needs post:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<RecyclingListData, ThrowOnError>): RequestResult<RecyclingListResponses, RecyclingListErrors, ThrowOnError>;
    /**
     * Start evergreen recycling
     *
     * Starts an evergreen recycling rule for a scheduled, publishing, or published post. Each occurrence repeats at the same wall-clock time in the post's time zone (DST-safe), optionally routed through a queue and rotating through up to 10 text variants. Posts targeting excluded platforms (YouTube, TikTok) are rejected with `recycling_platform_not_supported`. Needs post:schedule.
     */
    create<ThrowOnError extends boolean = false>(options: Options<RecyclingCreateData, ThrowOnError>): RequestResult<RecyclingCreateResponses, RecyclingCreateErrors, ThrowOnError>;
    /**
     * Get a recycling rule
     *
     * Reads one evergreen recycling rule, including its cadence, variants, occurrence count, next due instant, and current status. Needs post:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<RecyclingGetData, ThrowOnError>): RequestResult<RecyclingGetResponses, RecyclingGetErrors, ThrowOnError>;
    /**
     * Update a recycling rule
     *
     * Replaces a recycling rule's ending and/or text variants. Refused if the rule has ended or if the new ending excludes the next planned occurrence. Needs post:schedule, or to be the rule's starter.
     */
    update<ThrowOnError extends boolean = false>(options: Options<RecyclingUpdateData, ThrowOnError>): RequestResult<RecyclingUpdateResponses, RecyclingUpdateErrors, ThrowOnError>;
    /**
     * Pause a recycling rule
     *
     * Pauses an active recycling rule so no further occurrences are generated until resumed. Needs post:schedule, or to be the rule's starter.
     */
    pause<ThrowOnError extends boolean = false>(options: Options<RecyclingPauseData, ThrowOnError>): RequestResult<RecyclingPauseResponses, RecyclingPauseErrors, ThrowOnError>;
    /**
     * Resume a recycling rule
     *
     * Resumes a paused recycling rule, or one that ended for a recoverable reason (`contentRejected`, `noSocialAccounts`, `planLimit`, `queueFull`, `sourceWithdrawn`), optionally replacing its text variants. Needs post:schedule, or to be the rule's starter.
     */
    resume<ThrowOnError extends boolean = false>(options: Options<RecyclingResumeData, ThrowOnError>): RequestResult<RecyclingResumeResponses, RecyclingResumeErrors, ThrowOnError>;
    /**
     * Stop a recycling rule
     *
     * Permanently stops a recycling rule (`status: ended`, `endReason: stopped`). Occurrences already created keep their scheduled times. Needs post:schedule, or to be the rule's starter.
     */
    stop<ThrowOnError extends boolean = false>(options: Options<RecyclingStopData, ThrowOnError>): RequestResult<RecyclingStopResponses, RecyclingStopErrors, ThrowOnError>;
}
export declare class Feeds extends HeyApiClient {
    /**
     * List feeds
     *
     * Lists all automated RSS, Atom, and JSON feeds followed by the workspace. Needs post:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<FeedsListData, ThrowOnError>): RequestResult<FeedsListResponses, FeedsListErrors, ThrowOnError>;
    /**
     * Follow a feed
     *
     * Follows an RSS 2.0, Atom 1.0, or JSON Feed 1.1 at a public HTTPS address. The first read establishes a baseline without creating posts; subsequent hourly reads turn newly appearing items into drafts or queued posts (up to 3 per read and 12 per UTC day). Needs post:create, and post:schedule when mode is `queue`.
     */
    create<ThrowOnError extends boolean = false>(options: Options<FeedsCreateData, ThrowOnError>): RequestResult<FeedsCreateResponses, FeedsCreateErrors, ThrowOnError>;
    /**
     * Preview a feed
     *
     * Fetches a feed address once and renders its 5 newest items using the given template (or the default `{title}\n\n{link}` template) without following the feed or creating posts. Needs post:create.
     */
    preview<ThrowOnError extends boolean = false>(options: Options<FeedsPreviewData, ThrowOnError>): RequestResult<FeedsPreviewResponses, FeedsPreviewErrors, ThrowOnError>;
    /**
     * Remove a feed
     *
     * Stops following a feed and removes it from the workspace. Posts already created from it stay intact. Needs post:create.
     */
    delete<ThrowOnError extends boolean = false>(options: Options<FeedsDeleteData, ThrowOnError>): RequestResult<FeedsDeleteResponses, FeedsDeleteErrors, ThrowOnError>;
    /**
     * Get a feed
     *
     * Reads one feed's configuration, polling status, failure state, and next scheduled read time. Needs post:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<FeedsGetData, ThrowOnError>): RequestResult<FeedsGetResponses, FeedsGetErrors, ThrowOnError>;
    /**
     * Update a feed
     *
     * Updates a feed's mode (`draft` or `queue`), target social accounts, and template from the next read onward. Already created posts are unchanged. Needs post:create, and post:schedule when mode is `queue`.
     */
    update<ThrowOnError extends boolean = false>(options: Options<FeedsUpdateData, ThrowOnError>): RequestResult<FeedsUpdateResponses, FeedsUpdateErrors, ThrowOnError>;
    /**
     * Move a feed to a new address
     *
     * Changes the HTTPS address a feed is polled from and runs a fresh baseline read so existing items at the new address are not turned into posts. Needs post:create.
     */
    move<ThrowOnError extends boolean = false>(options: Options<FeedsMoveData, ThrowOnError>): RequestResult<FeedsMoveResponses, FeedsMoveErrors, ThrowOnError>;
    /**
     * Pause a feed
     *
     * Pauses polling for a feed until resumed. Needs post:create.
     */
    pause<ThrowOnError extends boolean = false>(options: Options<FeedsPauseData, ThrowOnError>): RequestResult<FeedsPauseResponses, FeedsPauseErrors, ThrowOnError>;
    /**
     * Resume a feed
     *
     * Resumes a paused or stopped feed with a fresh baseline read. If the original starter left the workspace, the caller takes over as starter. Needs post:create.
     */
    resume<ThrowOnError extends boolean = false>(options: Options<FeedsResumeData, ThrowOnError>): RequestResult<FeedsResumeResponses, FeedsResumeErrors, ThrowOnError>;
    /**
     * List a feed's recent items
     *
     * Returns up to 50 newest items encountered by the feed and what became of each (`made`, `heldBack`, `skipped`, `claimed`, or `abandoned`), with reason and created `postId`. Needs post:read.
     */
    items<ThrowOnError extends boolean = false>(options: Options<FeedsItemsData, ThrowOnError>): RequestResult<FeedsItemsResponses, FeedsItemsErrors, ThrowOnError>;
}
export declare class Tags extends HeyApiClient {
    /**
     * List the tags
     *
     * Lists the workspace's tags, oldest first: all of them, in one page. Needs post:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<TagsListData, ThrowOnError>): RequestResult<TagsListResponses, TagsListErrors, ThrowOnError>;
    /**
     * Create a tag
     *
     * Saves a tag: a name and a colour to label posts with. A workspace keeps 100. Needs post:update.
     */
    create<ThrowOnError extends boolean = false>(options: Options<TagsCreateData, ThrowOnError>): RequestResult<TagsCreateResponses, TagsCreateErrors, ThrowOnError>;
    /**
     * Remove a tag
     *
     * Removes a tag. Posts it already served keep what they took. Needs post:update.
     */
    remove<ThrowOnError extends boolean = false>(options: Options<TagsRemoveData, ThrowOnError>): RequestResult<TagsRemoveResponses, TagsRemoveErrors, ThrowOnError>;
    /**
     * Get a tag
     *
     * Answers one tag. Needs post:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<TagsGetData, ThrowOnError>): RequestResult<TagsGetResponses, TagsGetErrors, ThrowOnError>;
    /**
     * Replace a tag
     *
     * Replaces what a tag holds. Posts it already served keep what they took. Needs post:update.
     */
    replace<ThrowOnError extends boolean = false>(options: Options<TagsReplaceData, ThrowOnError>): RequestResult<TagsReplaceResponses, TagsReplaceErrors, ThrowOnError>;
}
export declare class Signatures extends HeyApiClient {
    /**
     * List the signatures
     *
     * Lists the workspace's signatures, oldest first: all of them, in one page. Needs post:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<SignaturesListData, ThrowOnError>): RequestResult<SignaturesListResponses, SignaturesListErrors, ThrowOnError>;
    /**
     * Create a signature
     *
     * Saves a signature: text to end posts with, for the whole workspace, one platform or one social account. A workspace keeps 50. Needs post:update.
     */
    create<ThrowOnError extends boolean = false>(options: Options<SignaturesCreateData, ThrowOnError>): RequestResult<SignaturesCreateResponses, SignaturesCreateErrors, ThrowOnError>;
    /**
     * Remove a signature
     *
     * Removes a signature. Posts it already served keep what they took. Needs post:update.
     */
    remove<ThrowOnError extends boolean = false>(options: Options<SignaturesRemoveData, ThrowOnError>): RequestResult<SignaturesRemoveResponses, SignaturesRemoveErrors, ThrowOnError>;
    /**
     * Get a signature
     *
     * Answers one signature. Needs post:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<SignaturesGetData, ThrowOnError>): RequestResult<SignaturesGetResponses, SignaturesGetErrors, ThrowOnError>;
    /**
     * Replace a signature
     *
     * Replaces what a signature holds. Posts it already served keep what they took. Needs post:update.
     */
    replace<ThrowOnError extends boolean = false>(options: Options<SignaturesReplaceData, ThrowOnError>): RequestResult<SignaturesReplaceResponses, SignaturesReplaceErrors, ThrowOnError>;
}
export declare class SocialAccountSets extends HeyApiClient {
    /**
     * List the social account sets
     *
     * Lists the workspace's social account sets, oldest first: all of them, in one page. Needs post:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<SocialAccountSetsListData, ThrowOnError>): RequestResult<SocialAccountSetsListResponses, SocialAccountSetsListErrors, ThrowOnError>;
    /**
     * Create a social account set
     *
     * Saves a social account set: 1 to 50 of the workspace's social accounts under a name, with the options posts take on some of them. A workspace keeps 50. Needs post:update.
     */
    create<ThrowOnError extends boolean = false>(options: Options<SocialAccountSetsCreateData, ThrowOnError>): RequestResult<SocialAccountSetsCreateResponses, SocialAccountSetsCreateErrors, ThrowOnError>;
    /**
     * Remove a social account set
     *
     * Removes a social account set. Posts it already served keep what they took. Needs post:update.
     */
    remove<ThrowOnError extends boolean = false>(options: Options<SocialAccountSetsRemoveData, ThrowOnError>): RequestResult<SocialAccountSetsRemoveResponses, SocialAccountSetsRemoveErrors, ThrowOnError>;
    /**
     * Get a social account set
     *
     * Answers one social account set. Needs post:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<SocialAccountSetsGetData, ThrowOnError>): RequestResult<SocialAccountSetsGetResponses, SocialAccountSetsGetErrors, ThrowOnError>;
    /**
     * Replace a social account set
     *
     * Replaces what a social account set holds. Posts it already served keep what they took. Needs post:update.
     */
    replace<ThrowOnError extends boolean = false>(options: Options<SocialAccountSetsReplaceData, ThrowOnError>): RequestResult<SocialAccountSetsReplaceResponses, SocialAccountSetsReplaceErrors, ThrowOnError>;
}
export declare class Usage extends HeyApiClient {
    /**
     * Get the usage and limits
     *
     * Answers a month's usage of the customer that pays for the workspace, meter by meter, what it costs past what is included, the bytes the workspace's files count, and the plan's limits. Needs billing:read in the workspace that pays.
     */
    get<ThrowOnError extends boolean = false>(options?: Options<UsageGetData, ThrowOnError>): RequestResult<UsageGetResponses, UsageGetErrors, ThrowOnError>;
}
export declare class Links extends HeyApiClient {
    /**
     * Get the short links' status
     *
     * Answers whether this server shortens links, what a short address starts with and how long it is, and whether the workspace's new posts ask for short links by default. Needs post:read.
     */
    status<ThrowOnError extends boolean = false>(options?: Options<LinksStatusData, ThrowOnError>): RequestResult<LinksStatusResponses, LinksStatusErrors, ThrowOnError>;
    /**
     * Set the short links' default
     *
     * Sets whether the workspace's new posts ask for short links unless they say otherwise. Needs organization:update.
     */
    setDefault<ThrowOnError extends boolean = false>(options: Options<LinksSetDefaultData, ThrowOnError>): RequestResult<LinksSetDefaultResponses, LinksSetDefaultErrors, ThrowOnError>;
    /**
     * List the short links
     *
     * Lists the workspace's short links, newest first, 50 a page unless `limit` says otherwise, each with its clicks from `from` to `to` (UTC days, both included, at most 92; by default the 30 days that end today). Pass the page's opaque `nextCursor` as `cursor` for the next one. A link is identified by its code. Needs analytics:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<LinksListData, ThrowOnError>): RequestResult<LinksListResponses, LinksListErrors, ThrowOnError>;
    /**
     * Get a short link
     *
     * Answers one short link with its clicks each day from `from` to `to` (UTC days, both included, at most 92; by default the 30 days that end today), oldest first. Needs analytics:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<LinksGetData, ThrowOnError>): RequestResult<LinksGetResponses, LinksGetErrors, ThrowOnError>;
}
export declare class Analytics extends HeyApiClient {
    /**
     * Export the analytics
     *
     * Answers the workspace's analytics from `from` to `to` (UTC days, both included, at most 366) as a file to save: CSV, or one JSON object a line. A cell a spreadsheet would read as a formula is written as text. Needs analytics:read.
     */
    export<ThrowOnError extends boolean = false>(options: Options<AnalyticsExportData, ThrowOnError>): RequestResult<AnalyticsExportResponses, AnalyticsExportErrors, ThrowOnError>;
    /**
     * List post analytics
     *
     * Lists tracked posts and their latest synced metrics from Peal's snapshot store (never burns platform API quotas), 50 per page up to 100. Defaults to the last 30 UTC days (at most 366), sorted by `publishedAt` descending. Supports filtering by account, platform, source, and tags, and sorting by metrics or `engagementRate` (null values always sort last). Needs analytics:read.
     */
    posts<ThrowOnError extends boolean = false>(options?: Options<AnalyticsPostsData, ThrowOnError>): RequestResult<AnalyticsPostsResponses, AnalyticsPostsErrors, ThrowOnError>;
    /**
     * Get a post's metric timeline
     *
     * Returns a tracked post's latest synced metrics and chronological snapshot history from Peal's snapshot store, oldest first. Accepts either a target id or a publishing post id. Needs analytics:read.
     */
    postTimeline<ThrowOnError extends boolean = false>(options: Options<AnalyticsPostTimelineData, ThrowOnError>): RequestResult<AnalyticsPostTimelineResponses, AnalyticsPostTimelineErrors, ThrowOnError>;
    /**
     * Get the analytics dashboard rollup
     *
     * Single-call rollup reading Peal's synced snapshot store: period totals beside the prior period of equal length (with `previousKept` retention indicator), per-account breakdown, daily time series, top posts by engagement, and most recent posts. Defaults to the last 30 UTC days (at most 366). Needs analytics:read.
     */
    dashboard<ThrowOnError extends boolean = false>(options?: Options<AnalyticsDashboardData, ThrowOnError>): RequestResult<AnalyticsDashboardResponses, AnalyticsDashboardErrors, ThrowOnError>;
    /**
     * Get daily aggregated metrics
     *
     * Returns one aggregated metric row per UTC calendar day across the workspace, optionally filtered by `socialAccountId` or `platform`, combining post metrics and account day snapshots from Peal's store. Defaults to the last 30 UTC days (at most 366). Needs analytics:read.
     */
    dailyMetrics<ThrowOnError extends boolean = false>(options?: Options<AnalyticsDailyMetricsData, ThrowOnError>): RequestResult<AnalyticsDailyMetricsResponses, AnalyticsDailyMetricsErrors, ThrowOnError>;
    /**
     * Get best times to post
     *
     * Computes when a social account's settled posts (older than 48 hours) performed best over the last 30, 90, or 180 days by weekday and hour in the requested IANA time zone. Slots with fewer than 3 posts have a null median, and nothing is ranked under 20 posts. Needs analytics:read.
     */
    bestTime<ThrowOnError extends boolean = false>(options: Options<AnalyticsBestTimeData, ThrowOnError>): RequestResult<AnalyticsBestTimeResponses, AnalyticsBestTimeErrors, ThrowOnError>;
    /**
     * Get follower statistics
     *
     * Returns current follower counts, absolute growth, growth percentage, and bucketed time series (`daily`, `weekly`, or `monthly`) from Peal's synced social account snapshots. Defaults to the last 30 UTC days (at most 366) at `daily` granularity. Preserves null where a platform does not report followers or when baseline is 0. Needs analytics:read.
     */
    followerStats<ThrowOnError extends boolean = false>(options?: Options<AnalyticsFollowerStatsData, ThrowOnError>): RequestResult<AnalyticsFollowerStatsResponses, AnalyticsFollowerStatsErrors, ThrowOnError>;
    /**
     * List synced external posts
     *
     * Lists posts published outside Peal that have been synced into Peal's snapshot store (never burns platform API quotas), 50 per page up to 100. Defaults to the last 30 UTC days (at most 366), sorted by `publishedAt` descending. Equivalent to `GET /api/v1/analytics/posts?source=external`. Needs analytics:read.
     */
    externalPosts<ThrowOnError extends boolean = false>(options?: Options<AnalyticsExternalPostsData, ThrowOnError>): RequestResult<AnalyticsExternalPostsResponses, AnalyticsExternalPostsErrors, ThrowOnError>;
    /**
     * Sync external posts from connected platforms (live)
     *
     * **Live platform call.** Fetches recent posts published outside Peal from connected accounts (Instagram, Facebook Pages, LinkedIn Pages, TikTok, YouTube, X, Threads, Pinterest, Bluesky, Mastodon) and imports them into Peal's snapshot store, deduplicating against existing Peal and external posts and respecting platform retention. Guarded by per-account rate limiting (1 live sync per account per minute) and `SocialAccountGate` (token serialization and renewal); up to 25 accounts per workspace-wide request. Needs analytics:read.
     */
    syncExternalPosts<ThrowOnError extends boolean = false>(options: Options<AnalyticsSyncExternalPostsData, ThrowOnError>): RequestResult<AnalyticsSyncExternalPostsResponses, AnalyticsSyncExternalPostsErrors, ThrowOnError>;
    /**
     * Incremental analytics delta sync
     *
     * Warehouse-friendly incremental sync reading Peal's snapshot store (never burns platform API quotas): returns only tracked posts and active social accounts whose `refreshedAt` advanced strictly past `cursor`, ordered ascending by refresh time. Always store `nextCursor` and poll until `hasMore` is false; subscribe to the `analytics.synced` webhook to be notified whenever fresh metrics land. Needs analytics:read.
     */
    delta<ThrowOnError extends boolean = false>(options?: Options<AnalyticsDeltaData, ThrowOnError>): RequestResult<AnalyticsDeltaResponses, AnalyticsDeltaErrors, ThrowOnError>;
    /**
     * Get content performance decay curve
     *
     * Computes average engagement, percentage of final engagement reached, impressions, views, and engagement rate across elapsed-time buckets (`1h` through `30d` since publish) from Peal's synced snapshot history (never burns platform API quotas). Defaults to the last 30 UTC days (at most 366). Empty buckets and unreported metrics stay null. Needs analytics:read.
     */
    contentDecay<ThrowOnError extends boolean = false>(options?: Options<AnalyticsContentDecayData, ThrowOnError>): RequestResult<AnalyticsContentDecayResponses, AnalyticsContentDecayErrors, ThrowOnError>;
    /**
     * Get posting frequency vs engagement correlation
     *
     * Groups posts into ISO weeks (Monday UTC) and cadence tiers (`1-2/wk`, `3-5/wk`, `6-10/wk`, `11+/wk`) from Peal's synced snapshot store (never burns platform API quotas), returning the Pearson correlation between weekly post volume and average per-post engagement (null under 3 active weeks or zero variance). Defaults to the last 30 UTC days (at most 366). Needs analytics:read.
     */
    postingFrequency<ThrowOnError extends boolean = false>(options?: Options<AnalyticsPostingFrequencyData, ThrowOnError>): RequestResult<AnalyticsPostingFrequencyResponses, AnalyticsPostingFrequencyErrors, ThrowOnError>;
    /**
     * Get Instagram account insights (live)
     *
     * **Live platform call.** Queries Instagram Graph API account insights (reach, views, accounts engaged, interactions, profile views, website clicks, likes, comments, shares, saves, and daily reach/follower deltas). Guarded by per-account rate limiting (10 live insight calls per account per minute) and `SocialAccountGate`. Defaults to the last 30 UTC days (Meta serves up to 30 days for daily follower counts). Needs analytics:read.
     */
    instagramAccountInsights<ThrowOnError extends boolean = false>(options: Options<AnalyticsInstagramAccountInsightsData, ThrowOnError>): RequestResult<AnalyticsInstagramAccountInsightsResponses, AnalyticsInstagramAccountInsightsErrors, ThrowOnError>;
    /**
     * Get Instagram audience demographics (live)
     *
     * **Live platform call.** Queries Instagram Graph API audience demographics (age/gender, top cities, top countries). Instagram requires at least 100 followers to return demographic breakdowns. Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    instagramDemographics<ThrowOnError extends boolean = false>(options: Options<AnalyticsInstagramDemographicsData, ThrowOnError>): RequestResult<AnalyticsInstagramDemographicsResponses, AnalyticsInstagramDemographicsErrors, ThrowOnError>;
    /**
     * Get Instagram follower history (live)
     *
     * **Live platform call.** Queries Instagram Graph API daily `follower_count` deltas (up to 30 days) alongside current follower count. For longer historical follower trends from Peal's snapshot store without calling Meta, use `GET /api/v1/analytics/follower-stats`. Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    instagramFollowerHistory<ThrowOnError extends boolean = false>(options: Options<AnalyticsInstagramFollowerHistoryData, ThrowOnError>): RequestResult<AnalyticsInstagramFollowerHistoryResponses, AnalyticsInstagramFollowerHistoryErrors, ThrowOnError>;
    /**
     * Get Instagram online followers by hour (live)
     *
     * **Live platform call.** Queries Instagram Graph API `online_followers` hourly activity distribution (hours 0–23). Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    instagramOnlineFollowers<ThrowOnError extends boolean = false>(options: Options<AnalyticsInstagramOnlineFollowersData, ThrowOnError>): RequestResult<AnalyticsInstagramOnlineFollowersResponses, AnalyticsInstagramOnlineFollowersErrors, ThrowOnError>;
    /**
     * Get Facebook Page insights (live)
     *
     * **Live platform call.** Queries Facebook Graph API daily Page insights (impressions, reach, post engagements, page views, fans, fan adds/removes, video views) plus current followers/fans. Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    facebookPageInsights<ThrowOnError extends boolean = false>(options: Options<AnalyticsFacebookPageInsightsData, ThrowOnError>): RequestResult<AnalyticsFacebookPageInsightsResponses, AnalyticsFacebookPageInsightsErrors, ThrowOnError>;
    /**
     * Get Facebook Page audience demographics (live)
     *
     * **Live platform call.** Queries Facebook Graph API Page audience demographics (age/gender, top cities, top countries). Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    facebookPageDemographics<ThrowOnError extends boolean = false>(options: Options<AnalyticsFacebookPageDemographicsData, ThrowOnError>): RequestResult<AnalyticsFacebookPageDemographicsResponses, AnalyticsFacebookPageDemographicsErrors, ThrowOnError>;
    /**
     * Get Facebook post reactions breakdown (live)
     *
     * **Live platform call.** Queries Facebook Graph API `post_reactions_by_type_total` breakdown (`like`, `love`, `wow`, `haha`, `sad`, `angry`) for one Page post. Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    facebookPostReactions<ThrowOnError extends boolean = false>(options: Options<AnalyticsFacebookPostReactionsData, ThrowOnError>): RequestResult<AnalyticsFacebookPostReactionsResponses, AnalyticsFacebookPostReactionsErrors, ThrowOnError>;
    /**
     * Get YouTube channel insights (live)
     *
     * **Live platform call.** Queries YouTube Analytics API v2 channel summary metrics (views, watch time, average view duration/percentage, likes, dislikes, comments, shares, subscribers gained/lost). Requires the `yt-analytics.readonly` OAuth scope on the connected Google token. Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    youtubeChannelInsights<ThrowOnError extends boolean = false>(options: Options<AnalyticsYoutubeChannelInsightsData, ThrowOnError>): RequestResult<AnalyticsYoutubeChannelInsightsResponses, AnalyticsYoutubeChannelInsightsErrors, ThrowOnError>;
    /**
     * Get YouTube daily views series (live)
     *
     * **Live platform call.** Queries YouTube Analytics API v2 daily views, watch time, engagement, and subscriber deltas over the requested date range. Requires the `yt-analytics.readonly` scope. Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    youtubeDailyViews<ThrowOnError extends boolean = false>(options: Options<AnalyticsYoutubeDailyViewsData, ThrowOnError>): RequestResult<AnalyticsYoutubeDailyViewsResponses, AnalyticsYoutubeDailyViewsErrors, ThrowOnError>;
    /**
     * Get YouTube video audience retention curve (live)
     *
     * **Live platform call.** Queries YouTube Analytics API v2 `elapsedVideoTimeRatio` audience watch ratio and relative retention performance for one video. Requires the `yt-analytics.readonly` scope. Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    youtubeVideoRetention<ThrowOnError extends boolean = false>(options: Options<AnalyticsYoutubeVideoRetentionData, ThrowOnError>): RequestResult<AnalyticsYoutubeVideoRetentionResponses, AnalyticsYoutubeVideoRetentionErrors, ThrowOnError>;
    /**
     * Get YouTube audience demographics (live)
     *
     * **Live platform call.** Queries YouTube Analytics API v2 viewer percentage by age group & gender and top countries by views and watch time. Requires the `yt-analytics.readonly` scope. Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    youtubeDemographics<ThrowOnError extends boolean = false>(options: Options<AnalyticsYoutubeDemographicsData, ThrowOnError>): RequestResult<AnalyticsYoutubeDemographicsResponses, AnalyticsYoutubeDemographicsErrors, ThrowOnError>;
    /**
     * Get Google Business Profile performance metrics (live)
     *
     * **Live platform call.** Queries Google Business Profile Performance API for daily and summary Search/Maps impressions (desktop & mobile), website clicks, call clicks, direction requests, and customer conversations. Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    googleBusinessPerformance<ThrowOnError extends boolean = false>(options: Options<AnalyticsGoogleBusinessPerformanceData, ThrowOnError>): RequestResult<AnalyticsGoogleBusinessPerformanceResponses, AnalyticsGoogleBusinessPerformanceErrors, ThrowOnError>;
    /**
     * Get Google Business Profile search keywords (live)
     *
     * **Live platform call.** Queries Google Business Profile Performance API monthly search keywords impressions for the location, preserving Google's privacy `threshold` vs exact `impressions` semantics. Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    googleBusinessSearchKeywords<ThrowOnError extends boolean = false>(options: Options<AnalyticsGoogleBusinessSearchKeywordsData, ThrowOnError>): RequestResult<AnalyticsGoogleBusinessSearchKeywordsResponses, AnalyticsGoogleBusinessSearchKeywordsErrors, ThrowOnError>;
    /**
     * Get TikTok account insights (live)
     *
     * **Live platform call.** Queries TikTok Display API account stats (`followers`, `following`, `totalLikes`, `videoCount`) plus a rollup of recent videos published inside the requested date range when `video.list` is granted. Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    tiktokAccountInsights<ThrowOnError extends boolean = false>(options: Options<AnalyticsTiktokAccountInsightsData, ThrowOnError>): RequestResult<AnalyticsTiktokAccountInsightsResponses, AnalyticsTiktokAccountInsightsErrors, ThrowOnError>;
    /**
     * Get TikTok follower demographics (live)
     *
     * **Live platform call.** Queries TikTok Business Account API follower demographics (gender, country, age range). Requires the TikTok Business Account API `business.account.insights` scope; standard Display API accounts answer 409. Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    tiktokDemographics<ThrowOnError extends boolean = false>(options: Options<AnalyticsTiktokDemographicsData, ThrowOnError>): RequestResult<AnalyticsTiktokDemographicsResponses, AnalyticsTiktokDemographicsErrors, ThrowOnError>;
    /**
     * Get LinkedIn organization analytics (live)
     *
     * **Live platform call.** Queries LinkedIn Community Management API for aggregate Organization Page share statistics (impressions, unique impressions, clicks, likes, comments, shares, engagement rate) and page views over the requested date range. Company pages with `rw_organization_admin` only. Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    linkedinOrganizationInsights<ThrowOnError extends boolean = false>(options: Options<AnalyticsLinkedinOrganizationInsightsData, ThrowOnError>): RequestResult<AnalyticsLinkedinOrganizationInsightsResponses, AnalyticsLinkedinOrganizationInsightsErrors, ThrowOnError>;
    /**
     * Get LinkedIn follower demographics (live)
     *
     * **Live platform call.** Queries LinkedIn Community Management API lifetime Organization Page follower statistics segmented by seniority, industry, job function, country, and company size (organic vs paid). Company pages with `rw_organization_admin` only. Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    linkedinFollowerDemographics<ThrowOnError extends boolean = false>(options: Options<AnalyticsLinkedinFollowerDemographicsData, ThrowOnError>): RequestResult<AnalyticsLinkedinFollowerDemographicsResponses, AnalyticsLinkedinFollowerDemographicsErrors, ThrowOnError>;
    /**
     * Get LinkedIn post reactions breakdown (live)
     *
     * **Live platform call.** Queries LinkedIn social metadata for one Organization post's reaction counts by type (`like`, `celebrate`, `love`, `insightful`, `support`, `funny`) and comment total. Guarded by per-account rate limiting (10 calls/account/minute) and `SocialAccountGate`. Needs analytics:read.
     */
    linkedinPostReactions<ThrowOnError extends boolean = false>(options: Options<AnalyticsLinkedinPostReactionsData, ThrowOnError>): RequestResult<AnalyticsLinkedinPostReactionsResponses, AnalyticsLinkedinPostReactionsErrors, ThrowOnError>;
}
export declare class InboxAnalytics extends HeyApiClient {
    /**
     * Daily inbox volume across DMs, comments, reviews, and mentions
     *
     * Returns daily counts and period totals of inbound DMs, outbound DMs, comments, reviews, and mentions bucketed in the requested IANA time zone.
     */
    volume<ThrowOnError extends boolean = false>(options?: Options<InboxAnalyticsVolumeData, ThrowOnError>): RequestResult<InboxAnalyticsVolumeResponses, InboxAnalyticsVolumeErrors, ThrowOnError>;
    /**
     * 7 × 24 day-of-week by hour inbox activity heatmap
     *
     * Returns all 168 day-of-week (`0` = Sunday .. `6` = Saturday) by hour (`0`..`23`) inbox activity cells in the requested IANA time zone.
     */
    heatmap<ThrowOnError extends boolean = false>(options?: Options<InboxAnalyticsHeatmapData, ThrowOnError>): RequestResult<InboxAnalyticsHeatmapResponses, InboxAnalyticsHeatmapErrors, ThrowOnError>;
    /**
     * Inbox volume breakdown by channel kind and platform
     *
     * Returns inbox volume totals and relative shares split by channel kind (`dm`, `comment`, `review`, `mention`) and by connected platform.
     */
    sourceBreakdown<ThrowOnError extends boolean = false>(options?: Options<InboxAnalyticsSourceBreakdownData, ThrowOnError>): RequestResult<InboxAnalyticsSourceBreakdownResponses, InboxAnalyticsSourceBreakdownErrors, ThrowOnError>;
    /**
     * Median, p95, and average first-response and resolution times
     *
     * Returns first-response time (first inbound message to first outbound reply) and resolution time (first inbound message to resolution for archived conversations) percentiles across workspace conversations.
     */
    responseTime<ThrowOnError extends boolean = false>(options?: Options<InboxAnalyticsResponseTimeData, ThrowOnError>): RequestResult<InboxAnalyticsResponseTimeResponses, InboxAnalyticsResponseTimeErrors, ThrowOnError>;
    /**
     * Social accounts ranked by total inbox activity volume
     *
     * Returns connected social accounts ordered by combined inbox volume (DMs, comments, reviews, mentions) along with per-account median first-response seconds.
     */
    topAccounts<ThrowOnError extends boolean = false>(options?: Options<InboxAnalyticsTopAccountsData, ThrowOnError>): RequestResult<InboxAnalyticsTopAccountsResponses, InboxAnalyticsTopAccountsErrors, ThrowOnError>;
    /**
     * Paginated per-conversation inbox performance metrics
     *
     * Returns cursor-paginated non-PII volume, first-response, and resolution metrics for workspace conversations active within the requested date range.
     */
    conversations<ThrowOnError extends boolean = false>(options?: Options<InboxAnalyticsConversationsData, ThrowOnError>): RequestResult<InboxAnalyticsConversationsResponses, InboxAnalyticsConversationsErrors, ThrowOnError>;
    /**
     * Detailed performance metrics for one conversation
     *
     * Returns non-PII message counts, first-response time, resolution time, turn count, and average reply gap for a single conversation.
     */
    conversation<ThrowOnError extends boolean = false>(options: Options<InboxAnalyticsConversationData, ThrowOnError>): RequestResult<InboxAnalyticsConversationResponses, InboxAnalyticsConversationErrors, ThrowOnError>;
}
export declare class Ads extends HeyApiClient {
    /**
     * List the ad networks
     *
     * Lists every ad network Peal supports and what this server offers of each: `off`, `read` (accounts connect and numbers are read) or `spend` (boosts too), and whether the network can ever spend. Needs ads:read.
     */
    listNetworks<ThrowOnError extends boolean = false>(options?: Options<AdsListNetworksData, ThrowOnError>): RequestResult<AdsListNetworksResponses, AdsListNetworksErrors, ThrowOnError>;
    /**
     * List the ad accounts
     *
     * Lists the workspace's connected ad accounts, by id, 50 a page unless `limit` says otherwise, with each account's network, currency, time zone, status and last read spend cap. Needs ads:read.
     */
    listAccounts<ThrowOnError extends boolean = false>(options?: Options<AdsListAccountsData, ThrowOnError>): RequestResult<AdsListAccountsResponses, AdsListAccountsErrors, ThrowOnError>;
    /**
     * Disconnect an ad account
     *
     * Disconnects an ad account from the workspace. Refused while any boost of the workspace on it is requested, active, unconfirmed or paused. Stops spending if this workspace held it; records of money committed stay. Needs ads:manage.
     */
    disconnectAccount<ThrowOnError extends boolean = false>(options: Options<AdsDisconnectAccountData, ThrowOnError>): RequestResult<AdsDisconnectAccountResponses, AdsDisconnectAccountErrors, ThrowOnError>;
    /**
     * Get an ad account
     *
     * Answers one connected ad account: its network, name, currency, time zone, status and its monthly spending ceiling and commitments when this workspace holds its spending. Needs ads:read.
     */
    getAccount<ThrowOnError extends boolean = false>(options: Options<AdsGetAccountData, ThrowOnError>): RequestResult<AdsGetAccountResponses, AdsGetAccountErrors, ThrowOnError>;
    /**
     * Stop spending on an ad account
     *
     * Stops an ad account spending through Peal. Refused while a boost on it is requested, active or unconfirmed. Stopping what is already stopped changes nothing. Owners only (ads:authorize), in their own session.
     */
    stopSpending<ThrowOnError extends boolean = false>(options: Options<AdsStopSpendingData, ThrowOnError>): RequestResult<AdsStopSpendingResponses, AdsStopSpendingErrors, ThrowOnError>;
    /**
     * Allow spending or change the monthly ceiling
     *
     * Allows an ad account to spend through Peal up to a monthly ceiling in integer minor units of its own currency, or changes that ceiling (lowering is always allowed). Owners only (ads:authorize), in their own session. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    allowSpending<ThrowOnError extends boolean = false>(options: Options<AdsAllowSpendingData, ThrowOnError>): RequestResult<AdsAllowSpendingResponses, AdsAllowSpendingErrors, ThrowOnError>;
    /**
     * Boost a published post
     *
     * Boosts a published Facebook or Instagram feed post on a connected ad account, committing its budget atomically against the account's monthly spending ceiling before creating objects paused and activating innermost-out. Send `Idempotency-Key` so retries never place a boost twice. Send `validateOnly: true` to run a dry-run checking plan rules, billing `managedAds` allowance, account/network standing, monthly ceiling, and post eligibility without committing spend. Needs ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    boost<ThrowOnError extends boolean = false>(options: Options<AdsBoostData, ThrowOnError>): RequestResult<AdsBoostResponses, AdsBoostErrors, ThrowOnError>;
    /**
     * List the boosts
     *
     * Lists the workspace's boosts, newest first, 30 a page unless `limit` says otherwise, optionally filtered by `adAccountId` or `postId`. Needs ads:read.
     */
    listBoosts<ThrowOnError extends boolean = false>(options?: Options<AdsListBoostsData, ThrowOnError>): RequestResult<AdsListBoostsResponses, AdsListBoostsErrors, ThrowOnError>;
    /**
     * Get a boost
     *
     * Answers one boost's full details: its order, ceiling commitment, status, created network objects, pending pause/resume/stop flags, and coded failure reason if failed. Needs ads:read.
     */
    getBoost<ThrowOnError extends boolean = false>(options: Options<AdsGetBoostData, ThrowOnError>): RequestResult<AdsGetBoostResponses, AdsGetBoostErrors, ThrowOnError>;
    /**
     * Pause a running boost
     *
     * Asks the ad network to pause a running boost. Its ceiling commitment stays counted whole so a later resume always fits. Idempotent when already pausing or not active. Needs ads:spend or ads:manage. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    pauseBoost<ThrowOnError extends boolean = false>(options: Options<AdsPauseBoostData, ThrowOnError>): RequestResult<AdsPauseBoostResponses, AdsPauseBoostErrors, ThrowOnError>;
    /**
     * Resume a paused boost
     *
     * Resumes a paused boost after re-checking the monthly spending ceiling, owner authorization, operator mode, and run end time, then activating the campaign at the network. Needs ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    resumeBoost<ThrowOnError extends boolean = false>(options: Options<AdsResumeBoostData, ThrowOnError>): RequestResult<AdsResumeBoostResponses, AdsResumeBoostErrors, ThrowOnError>;
    /**
     * Stop a boost for good
     *
     * Stops a boost permanently: immediately if nothing has run yet, otherwise once the ad network confirms its campaign is paused. Idempotent when already stopping or ended. Needs ads:spend or ads:manage. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    stopBoost<ThrowOnError extends boolean = false>(options: Options<AdsStopBoostData, ThrowOnError>): RequestResult<AdsStopBoostResponses, AdsStopBoostErrors, ThrowOnError>;
    /**
     * List an ad account's campaigns
     *
     * Lists the campaigns of one connected ad account, as last read from its ad network, 50 a page unless `limit` says otherwise. Needs ads:read.
     */
    listCampaigns<ThrowOnError extends boolean = false>(options: Options<AdsListCampaignsData, ThrowOnError>): RequestResult<AdsListCampaignsResponses, AdsListCampaignsErrors, ThrowOnError>;
    /**
     * Create a campaign
     *
     * Creates a campaign on a connected ad account (defaults to `paused`). Budgeted or active campaigns atomically reserve spend against the monthly ceiling and check `managedAds` allowance. Needs ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    createCampaign<ThrowOnError extends boolean = false>(options: Options<AdsCreateCampaignData, ThrowOnError>): RequestResult<AdsCreateCampaignResponses, AdsCreateCampaignErrors, ThrowOnError>;
    /**
     * Get account ad insights
     *
     * Returns daily spend (in minor units of the account's currency), impressions, clicks and results for a connected ad account from `since` to `until` (both included, at most 396 days), with totals over the range. Days with no read data are omitted. Needs ads:read.
     */
    getAccountInsights<ThrowOnError extends boolean = false>(options: Options<AdsGetAccountInsightsData, ThrowOnError>): RequestResult<AdsGetAccountInsightsResponses, AdsGetAccountInsightsErrors, ThrowOnError>;
    /**
     * Get campaign ad insights
     *
     * Returns per-campaign spend (in minor units of the account's currency), impressions, clicks and results for a connected ad account from `since` to `until` (both included, at most 396 days), highest spend first (500 at most). Needs ads:read.
     */
    getCampaignInsights<ThrowOnError extends boolean = false>(options: Options<AdsGetCampaignInsightsData, ThrowOnError>): RequestResult<AdsGetCampaignInsightsResponses, AdsGetCampaignInsightsErrors, ThrowOnError>;
    /**
     * Get paid insights for a post
     *
     * Returns every boost of a post in the workspace, newest first (100 at most), with its status and lifetime campaign spend (in minor units of its ad account's currency), impressions, clicks and results as last read from the ad network. Needs ads:read.
     */
    getPostInsights<ThrowOnError extends boolean = false>(options: Options<AdsGetPostInsightsData, ThrowOnError>): RequestResult<AdsGetPostInsightsResponses, AdsGetPostInsightsErrors, ThrowOnError>;
    /**
     * Create a standalone ad
     *
     * Atomically reserves budget against the ad account's monthly ceiling, creates a campaign, ad set, and ad paused (default `PAUSED`), and when `activate: true` activates innermost-out (ad -> ad set -> campaign). Supports `validateOnly: true` dry-run and `Idempotency-Key`. Needs ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    createStandaloneAd<ThrowOnError extends boolean = false>(options: Options<AdsCreateStandaloneAdData, ThrowOnError>): RequestResult<AdsCreateStandaloneAdResponses, AdsCreateStandaloneAdErrors, ThrowOnError>;
    /**
     * Bulk update campaign statuses
     *
     * Transitions up to 50 campaigns on one ad account through its serial gate. Turning campaigns `active` checks spending authorization, monthly ceiling standing, and `managedAds` allowance. Needs ads:spend (or ads:manage when pausing/archiving). The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    bulkSetCampaignStatus<ThrowOnError extends boolean = false>(options: Options<AdsBulkSetCampaignStatusData, ThrowOnError>): RequestResult<AdsBulkSetCampaignStatusResponses, AdsBulkSetCampaignStatusErrors, ThrowOnError>;
    /**
     * Delete a campaign
     *
     * Deletes a campaign at its ad network. Needs ads:spend or ads:manage.
     */
    deleteCampaign<ThrowOnError extends boolean = false>(options: Options<AdsDeleteCampaignData, ThrowOnError>): RequestResult<AdsDeleteCampaignResponses, AdsDeleteCampaignErrors, ThrowOnError>;
    /**
     * Get a campaign
     *
     * Reads one campaign's full details from its ad network. Needs ads:read.
     */
    getCampaign<ThrowOnError extends boolean = false>(options: Options<AdsGetCampaignData, ThrowOnError>): RequestResult<AdsGetCampaignResponses, AdsGetCampaignErrors, ThrowOnError>;
    /**
     * Update a campaign
     *
     * Updates mutable fields of a campaign. Budget changes validate currency, rules, `managedAds` allowance, and reserve additional commitment against the monthly ceiling. Needs ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    updateCampaign<ThrowOnError extends boolean = false>(options: Options<AdsUpdateCampaignData, ThrowOnError>): RequestResult<AdsUpdateCampaignResponses, AdsUpdateCampaignErrors, ThrowOnError>;
    /**
     * Change a campaign's status
     *
     * Transitions a campaign to `active`, `paused`, or `archived`. Activating requires `ads:spend`, owner spending authorization, and `managedAds` allowance; a lost activation answer returns `unconfirmed`. Needs ads:spend (or ads:manage when pausing/archiving). The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    setCampaignStatus<ThrowOnError extends boolean = false>(options: Options<AdsSetCampaignStatusData, ThrowOnError>): RequestResult<AdsSetCampaignStatusResponses, AdsSetCampaignStatusErrors, ThrowOnError>;
    /**
     * Duplicate a campaign
     *
     * Duplicates a campaign at its ad network (defaults to `paused`). Activating the copy requires spending authorization and `managedAds` allowance. Needs ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    duplicateCampaign<ThrowOnError extends boolean = false>(options: Options<AdsDuplicateCampaignData, ThrowOnError>): RequestResult<AdsDuplicateCampaignResponses, AdsDuplicateCampaignErrors, ThrowOnError>;
    /**
     * Get unified campaign -> ad set -> ad tree
     *
     * Returns the ad account's full campaign -> ad set -> ad hierarchy with aggregated spend/impression/click/result metrics and optional period-over-period comparison. Needs ads:read.
     */
    getAdsTree<ThrowOnError extends boolean = false>(options: Options<AdsGetAdsTreeData, ThrowOnError>): RequestResult<AdsGetAdsTreeResponses, AdsGetAdsTreeErrors, ThrowOnError>;
    /**
     * List ad sets
     *
     * Lists ad sets / ad groups on a connected ad account, optionally filtered by `campaignId`, 50 a page unless `limit` says otherwise. Needs ads:read.
     */
    listAdSets<ThrowOnError extends boolean = false>(options: Options<AdsListAdSetsData, ThrowOnError>): RequestResult<AdsListAdSetsResponses, AdsListAdSetsErrors, ThrowOnError>;
    /**
     * Create an ad set
     *
     * Creates an ad set under a campaign (defaults to `paused`) after reserving its budget atomically against the monthly ceiling and checking `managedAds` allowance. Needs ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    createAdSet<ThrowOnError extends boolean = false>(options: Options<AdsCreateAdSetData, ThrowOnError>): RequestResult<AdsCreateAdSetResponses, AdsCreateAdSetErrors, ThrowOnError>;
    /**
     * Delete an ad set
     *
     * Deletes an ad set at its ad network. Needs ads:spend or ads:manage.
     */
    deleteAdSet<ThrowOnError extends boolean = false>(options: Options<AdsDeleteAdSetData, ThrowOnError>): RequestResult<AdsDeleteAdSetResponses, AdsDeleteAdSetErrors, ThrowOnError>;
    /**
     * Get an ad set
     *
     * Reads one ad set's full details from its ad network. Needs ads:read.
     */
    getAdSet<ThrowOnError extends boolean = false>(options: Options<AdsGetAdSetData, ThrowOnError>): RequestResult<AdsGetAdSetResponses, AdsGetAdSetErrors, ThrowOnError>;
    /**
     * Update an ad set
     *
     * Updates mutable fields of an ad set. Budget increases reserve commitment against the monthly ceiling and check `managedAds` allowance. Needs ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    updateAdSet<ThrowOnError extends boolean = false>(options: Options<AdsUpdateAdSetData, ThrowOnError>): RequestResult<AdsUpdateAdSetResponses, AdsUpdateAdSetErrors, ThrowOnError>;
    /**
     * Change an ad set's status
     *
     * Transitions an ad set to `active`, `paused`, or `archived`. Activating requires `ads:spend`, owner spending authorization, and `managedAds` allowance. Needs ads:spend (or ads:manage when pausing/archiving). The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    setAdSetStatus<ThrowOnError extends boolean = false>(options: Options<AdsSetAdSetStatusData, ThrowOnError>): RequestResult<AdsSetAdSetStatusResponses, AdsSetAdSetStatusErrors, ThrowOnError>;
    /**
     * Duplicate an ad set
     *
     * Duplicates an ad set at its ad network (defaults to `paused`). Needs ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    duplicateAdSet<ThrowOnError extends boolean = false>(options: Options<AdsDuplicateAdSetData, ThrowOnError>): RequestResult<AdsDuplicateAdSetResponses, AdsDuplicateAdSetErrors, ThrowOnError>;
    /**
     * List ads alerts
     *
     * Lists actionable ads alerts across the workspace's connected ad accounts (disapproved ads, unusable accounts, unconfirmed boosts, spending cap alerts). Needs ads:read.
     */
    listAlerts<ThrowOnError extends boolean = false>(options?: Options<AdsListAlertsData, ThrowOnError>): RequestResult<AdsListAlertsResponses, AdsListAlertsErrors, ThrowOnError>;
    /**
     * Dismiss an ads alert
     *
     * Marks an ads alert as dismissed for this workspace. Needs ads:manage or ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    dismissAlert<ThrowOnError extends boolean = false>(options: Options<AdsDismissAlertData, ThrowOnError>): RequestResult<AdsDismissAlertResponses, AdsDismissAlertErrors, ThrowOnError>;
    /**
     * List ads
     *
     * Lists ads on a connected ad account, optionally filtered by `campaignId` or `adSetId`, 50 a page unless `limit` says otherwise. Needs ads:read.
     */
    listAds<ThrowOnError extends boolean = false>(options: Options<AdsListAdsData, ThrowOnError>): RequestResult<AdsListAdsResponses, AdsListAdsErrors, ThrowOnError>;
    /**
     * Delete an ad
     *
     * Deletes an ad at its ad network. Needs ads:spend or ads:manage.
     */
    deleteAd<ThrowOnError extends boolean = false>(options: Options<AdsDeleteAdData, ThrowOnError>): RequestResult<AdsDeleteAdResponses, AdsDeleteAdErrors, ThrowOnError>;
    /**
     * Get an ad
     *
     * Reads one ad's full details from its ad network. Needs ads:read.
     */
    getAd<ThrowOnError extends boolean = false>(options: Options<AdsGetAdData, ThrowOnError>): RequestResult<AdsGetAdResponses, AdsGetAdErrors, ThrowOnError>;
    /**
     * Update an ad
     *
     * Updates mutable fields (name or creative) of an existing ad. Needs ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    updateAd<ThrowOnError extends boolean = false>(options: Options<AdsUpdateAdData, ThrowOnError>): RequestResult<AdsUpdateAdResponses, AdsUpdateAdErrors, ThrowOnError>;
    /**
     * Change an ad's status
     *
     * Transitions an ad to `active`, `paused`, or `archived`. Activating requires `ads:spend`, owner spending authorization, and `managedAds` allowance. Needs ads:spend (or ads:manage when pausing/archiving). The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    setAdStatus<ThrowOnError extends boolean = false>(options: Options<AdsSetAdStatusData, ThrowOnError>): RequestResult<AdsSetAdStatusResponses, AdsSetAdStatusErrors, ThrowOnError>;
    /**
     * Duplicate an ad
     *
     * Duplicates an ad at its ad network (defaults to `paused`). Needs ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    duplicateAd<ThrowOnError extends boolean = false>(options: Options<AdsDuplicateAdData, ThrowOnError>): RequestResult<AdsDuplicateAdResponses, AdsDuplicateAdErrors, ThrowOnError>;
    /**
     * Get an ad's review verdict
     *
     * Returns the ad network's review status and coded policy/delivery issues for one ad (never raw network error messages). Needs ads:read.
     */
    getAdReview<ThrowOnError extends boolean = false>(options: Options<AdsGetAdReviewData, ThrowOnError>): RequestResult<AdsGetAdReviewResponses, AdsGetAdReviewErrors, ThrowOnError>;
}
export declare class AdsCreatives extends HeyApiClient {
    /**
     * Get campaign granular analytics
     *
     * Returns campaign performance metrics with optional demographic and placement breakdowns (`age`, `gender`, `country`, `publisher_platform`, `device_platform`, `region`). Needs ads:read.
     */
    getCampaignAnalytics<ThrowOnError extends boolean = false>(options: Options<AdsCreativesGetCampaignAnalyticsData, ThrowOnError>): RequestResult<AdsCreativesGetCampaignAnalyticsResponses, AdsCreativesGetCampaignAnalyticsErrors, ThrowOnError>;
    /**
     * List ad creatives
     *
     * Lists creatives on a connected ad account, 50 a page unless `limit` says otherwise. Needs ads:read.
     */
    listCreatives<ThrowOnError extends boolean = false>(options: Options<AdsCreativesListCreativesData, ThrowOnError>): RequestResult<AdsCreativesListCreativesResponses, AdsCreativesListCreativesErrors, ThrowOnError>;
    /**
     * Create an ad creative
     *
     * Creates a reusable ad creative on a connected ad account. Needs ads:spend or ads:manage. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    createCreative<ThrowOnError extends boolean = false>(options: Options<AdsCreativesCreateCreativeData, ThrowOnError>): RequestResult<AdsCreativesCreateCreativeResponses, AdsCreativesCreateCreativeErrors, ThrowOnError>;
    /**
     * Delete an ad creative
     *
     * Deletes an ad creative at its ad network. Needs ads:spend or ads:manage.
     */
    deleteCreative<ThrowOnError extends boolean = false>(options: Options<AdsCreativesDeleteCreativeData, ThrowOnError>): RequestResult<AdsCreativesDeleteCreativeResponses, AdsCreativesDeleteCreativeErrors, ThrowOnError>;
    /**
     * Get an ad creative
     *
     * Reads one ad creative's details from its ad network. Needs ads:read.
     */
    getCreative<ThrowOnError extends boolean = false>(options: Options<AdsCreativesGetCreativeData, ThrowOnError>): RequestResult<AdsCreativesGetCreativeResponses, AdsCreativesGetCreativeErrors, ThrowOnError>;
    /**
     * Update an ad creative
     *
     * Updates mutable fields of an ad creative. Needs ads:spend or ads:manage. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    updateCreative<ThrowOnError extends boolean = false>(options: Options<AdsCreativesUpdateCreativeData, ThrowOnError>): RequestResult<AdsCreativesUpdateCreativeResponses, AdsCreativesUpdateCreativeErrors, ThrowOnError>;
    /**
     * List ad images
     *
     * Lists uploaded image assets in the ad account's library. Needs ads:read.
     */
    listAdImages<ThrowOnError extends boolean = false>(options: Options<AdsCreativesListAdImagesData, ThrowOnError>): RequestResult<AdsCreativesListAdImagesResponses, AdsCreativesListAdImagesErrors, ThrowOnError>;
    /**
     * Upload an ad image
     *
     * Uploads an image asset to the ad account's media library and returns its image hash. Needs ads:spend or ads:manage. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    uploadAdImage<ThrowOnError extends boolean = false>(options: Options<AdsCreativesUploadAdImageData, ThrowOnError>): RequestResult<AdsCreativesUploadAdImageResponses, AdsCreativesUploadAdImageErrors, ThrowOnError>;
    /**
     * List ad videos
     *
     * Lists uploaded video assets in the ad account's library. Needs ads:read.
     */
    listAdVideos<ThrowOnError extends boolean = false>(options: Options<AdsCreativesListAdVideosData, ThrowOnError>): RequestResult<AdsCreativesListAdVideosResponses, AdsCreativesListAdVideosErrors, ThrowOnError>;
    /**
     * Upload an ad video
     *
     * Uploads a video asset from a media URL to the ad account's library. Needs ads:spend or ads:manage. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    uploadAdVideo<ThrowOnError extends boolean = false>(options: Options<AdsCreativesUploadAdVideoData, ThrowOnError>): RequestResult<AdsCreativesUploadAdVideoResponses, AdsCreativesUploadAdVideoErrors, ThrowOnError>;
    /**
     * Delete an ad video
     *
     * Deletes a video asset from the ad account's library. Needs ads:spend or ads:manage.
     */
    deleteAdVideo<ThrowOnError extends boolean = false>(options: Options<AdsCreativesDeleteAdVideoData, ThrowOnError>): RequestResult<AdsCreativesDeleteAdVideoResponses, AdsCreativesDeleteAdVideoErrors, ThrowOnError>;
    /**
     * Generate an ad preview
     *
     * Generates a placement preview for a creative specification before launching an ad. Needs ads:read. Sent again under the same `Idempotency-Key`, it runs again rather than give back its first answer. The ad network's preview address expires, and a preview changes nothing. The SDK does not send this request again by itself after a timeout or a `5xx`.
     */
    generateAdPreview<ThrowOnError extends boolean = false>(options: Options<AdsCreativesGenerateAdPreviewData, ThrowOnError>): RequestResult<AdsCreativesGenerateAdPreviewResponses, AdsCreativesGenerateAdPreviewErrors, ThrowOnError>;
    /**
     * Get ad account performance summary
     *
     * Returns account-wide KPI totals, top campaigns by spend, and optional period comparison. Needs ads:read.
     */
    getAdsPerformance<ThrowOnError extends boolean = false>(options: Options<AdsCreativesGetAdsPerformanceData, ThrowOnError>): RequestResult<AdsCreativesGetAdsPerformanceResponses, AdsCreativesGetAdsPerformanceErrors, ThrowOnError>;
    /**
     * Get ad performance timeline
     *
     * Returns chronological spend, impressions, clicks, results, CTR, CPC, and CPM bucketed by day, week, or month. Needs ads:read.
     */
    getAdsTimeline<ThrowOnError extends boolean = false>(options: Options<AdsCreativesGetAdsTimelineData, ThrowOnError>): RequestResult<AdsCreativesGetAdsTimelineResponses, AdsCreativesGetAdsTimelineErrors, ThrowOnError>;
    /**
     * Run a live ads insights query
     *
     * Queries the ad network live for granular insights at account, campaign, ad set, or ad level with optional breakdowns. Needs ads:read.
     */
    queryAdsInsights<ThrowOnError extends boolean = false>(options: Options<AdsCreativesQueryAdsInsightsData, ThrowOnError>): RequestResult<AdsCreativesQueryAdsInsightsResponses, AdsCreativesQueryAdsInsightsErrors, ThrowOnError>;
    /**
     * Create an asynchronous ads report
     *
     * Starts an asynchronous insights report job at the ad network for large date ranges or multi-dimensional breakdowns. Needs ads:read. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    createAdsReport<ThrowOnError extends boolean = false>(options: Options<AdsCreativesCreateAdsReportData, ThrowOnError>): RequestResult<AdsCreativesCreateAdsReportResponses, AdsCreativesCreateAdsReportErrors, ThrowOnError>;
    /**
     * Poll an asynchronous ads report
     *
     * Reads the status and (once completed) rows of an asynchronous ads report job. Needs ads:read.
     */
    getAdsReport<ThrowOnError extends boolean = false>(options: Options<AdsCreativesGetAdsReportData, ThrowOnError>): RequestResult<AdsCreativesGetAdsReportResponses, AdsCreativesGetAdsReportErrors, ThrowOnError>;
    /**
     * List staged ad changes
     *
     * Lists proposed ad mutations staged for human-in-the-loop review before committing spend. Needs ads:read.
     */
    listStagedChanges<ThrowOnError extends boolean = false>(options?: Options<AdsCreativesListStagedChangesData, ThrowOnError>): RequestResult<AdsCreativesListStagedChangesResponses, AdsCreativesListStagedChangesErrors, ThrowOnError>;
    /**
     * Stage an ad change for review
     *
     * Stages a proposed ad creation or mutation for human review without committing spend or calling the ad network. Needs ads:read or ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    createStagedChange<ThrowOnError extends boolean = false>(options: Options<AdsCreativesCreateStagedChangeData, ThrowOnError>): RequestResult<AdsCreativesCreateStagedChangeResponses, AdsCreativesCreateStagedChangeErrors, ThrowOnError>;
    /**
     * Delete a staged ad change
     *
     * Discards and removes a staged ad change. Needs ads:manage or ads:spend.
     */
    deleteStagedChange<ThrowOnError extends boolean = false>(options: Options<AdsCreativesDeleteStagedChangeData, ThrowOnError>): RequestResult<AdsCreativesDeleteStagedChangeResponses, AdsCreativesDeleteStagedChangeErrors, ThrowOnError>;
    /**
     * Get a staged ad change
     *
     * Reads one staged ad change awaiting review or already confirmed. Needs ads:read.
     */
    getStagedChange<ThrowOnError extends boolean = false>(options: Options<AdsCreativesGetStagedChangeData, ThrowOnError>): RequestResult<AdsCreativesGetStagedChangeResponses, AdsCreativesGetStagedChangeErrors, ThrowOnError>;
    /**
     * Edit a staged ad change
     *
     * Updates a pending staged change's summary, payload, or spend estimate before confirmation. Needs ads:manage or ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    updateStagedChange<ThrowOnError extends boolean = false>(options: Options<AdsCreativesUpdateStagedChangeData, ThrowOnError>): RequestResult<AdsCreativesUpdateStagedChangeResponses, AdsCreativesUpdateStagedChangeErrors, ThrowOnError>;
    /**
     * Confirm and execute a staged ad change
     *
     * Executes a pending staged ad change under full money invariants (atomic ceiling reservation, `managedAds` allowance, serial gate, and innermost-out activation). Needs ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    confirmStagedChange<ThrowOnError extends boolean = false>(options: Options<AdsCreativesConfirmStagedChangeData, ThrowOnError>): RequestResult<AdsCreativesConfirmStagedChangeResponses, AdsCreativesConfirmStagedChangeErrors, ThrowOnError>;
    /**
     * Restage an ad change
     *
     * Clones an existing staged change (e.g. failed or confirmed) into a fresh `pending` staged change for re-review. Needs ads:manage or ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    restageChange<ThrowOnError extends boolean = false>(options: Options<AdsCreativesRestageChangeData, ThrowOnError>): RequestResult<AdsCreativesRestageChangeResponses, AdsCreativesRestageChangeErrors, ThrowOnError>;
    /**
     * Get a preview of an existing ad
     *
     * Renders a placement preview for an existing ad at its ad network. Needs ads:read.
     */
    getAdPreview<ThrowOnError extends boolean = false>(options: Options<AdsCreativesGetAdPreviewData, ThrowOnError>): RequestResult<AdsCreativesGetAdPreviewResponses, AdsCreativesGetAdPreviewErrors, ThrowOnError>;
    /**
     * Get ad granular analytics
     *
     * Returns ad-level performance metrics with optional demographic and placement breakdowns (`age`, `gender`, `country`, `publisher_platform`, `device_platform`, `region`). Needs ads:read.
     */
    getAdAnalytics<ThrowOnError extends boolean = false>(options: Options<AdsCreativesGetAdAnalyticsData, ThrowOnError>): RequestResult<AdsCreativesGetAdAnalyticsResponses, AdsCreativesGetAdAnalyticsErrors, ThrowOnError>;
}
export declare class AdsTargeting extends HeyApiClient {
    /**
     * Search targeting interests
     *
     * Searches available interest targeting options for a connected ad account. Needs ads:read.
     */
    searchInterests<ThrowOnError extends boolean = false>(options: Options<AdsTargetingSearchInterestsData, ThrowOnError>): RequestResult<AdsTargetingSearchInterestsResponses, AdsTargetingSearchInterestsErrors, ThrowOnError>;
    /**
     * Search targeting options
     *
     * Searches interests, behaviors, demographics, employers, job titles, locations, or keywords on a connected ad account. Needs ads:read.
     */
    searchTargeting<ThrowOnError extends boolean = false>(options: Options<AdsTargetingSearchTargetingData, ThrowOnError>): RequestResult<AdsTargetingSearchTargetingResponses, AdsTargetingSearchTargetingErrors, ThrowOnError>;
    /**
     * Browse targeting taxonomy
     *
     * Browses the ad network's hierarchical targeting categories for a connected ad account. Needs ads:read.
     */
    browseTargeting<ThrowOnError extends boolean = false>(options: Options<AdsTargetingBrowseTargetingData, ThrowOnError>): RequestResult<AdsTargetingBrowseTargetingResponses, AdsTargetingBrowseTargetingErrors, ThrowOnError>;
    /**
     * Estimate audience reach
     *
     * Estimates the reachable audience size for a targeting specification before spending. Needs ads:read. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    estimateReach<ThrowOnError extends boolean = false>(options: Options<AdsTargetingEstimateReachData, ThrowOnError>): RequestResult<AdsTargetingEstimateReachResponses, AdsTargetingEstimateReachErrors, ThrowOnError>;
    /**
     * Estimate suggested bid pricing
     *
     * Estimates suggested bid ranges (in integer minor units) and daily reach bounds for a targeting spec and optimization goal. Needs ads:read. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    estimateBidPricing<ThrowOnError extends boolean = false>(options: Options<AdsTargetingEstimateBidPricingData, ThrowOnError>): RequestResult<AdsTargetingEstimateBidPricingResponses, AdsTargetingEstimateBidPricingErrors, ThrowOnError>;
    /**
     * List custom audiences
     *
     * Lists custom and lookalike audiences on a connected ad account, 50 a page unless `limit` says otherwise. Needs ads:read.
     */
    listAudiences<ThrowOnError extends boolean = false>(options: Options<AdsTargetingListAudiencesData, ThrowOnError>): RequestResult<AdsTargetingListAudiencesResponses, AdsTargetingListAudiencesErrors, ThrowOnError>;
    /**
     * Create a custom audience
     *
     * Creates a custom or lookalike audience. Customer-list audiences require explicit `customerFileSource` and `consentConfirmed: true`. Needs ads:manage or ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    createAudience<ThrowOnError extends boolean = false>(options: Options<AdsTargetingCreateAudienceData, ThrowOnError>): RequestResult<AdsTargetingCreateAudienceResponses, AdsTargetingCreateAudienceErrors, ThrowOnError>;
    /**
     * Delete a custom audience
     *
     * Deletes a custom audience at its ad network. Needs ads:manage or ads:spend.
     */
    deleteAudience<ThrowOnError extends boolean = false>(options: Options<AdsTargetingDeleteAudienceData, ThrowOnError>): RequestResult<AdsTargetingDeleteAudienceResponses, AdsTargetingDeleteAudienceErrors, ThrowOnError>;
    /**
     * Get a custom audience
     *
     * Reads one custom audience from its ad network. Needs ads:read.
     */
    getAudience<ThrowOnError extends boolean = false>(options: Options<AdsTargetingGetAudienceData, ThrowOnError>): RequestResult<AdsTargetingGetAudienceResponses, AdsTargetingGetAudienceErrors, ThrowOnError>;
    /**
     * Update a custom audience
     *
     * Updates a custom audience's name or description. Needs ads:manage or ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    updateAudience<ThrowOnError extends boolean = false>(options: Options<AdsTargetingUpdateAudienceData, ThrowOnError>): RequestResult<AdsTargetingUpdateAudienceResponses, AdsTargetingUpdateAudienceErrors, ThrowOnError>;
    /**
     * Remove users from a custom audience
     *
     * Normalizes and SHA-256 hashes user identifiers server-side and removes matching members from the custom audience. Raw PII is never stored or logged. Needs ads:manage or ads:spend.
     */
    removeAudienceUsers<ThrowOnError extends boolean = false>(options: Options<AdsTargetingRemoveAudienceUsersData, ThrowOnError>): RequestResult<AdsTargetingRemoveAudienceUsersResponses, AdsTargetingRemoveAudienceUsersErrors, ThrowOnError>;
    /**
     * Add users to a custom audience
     *
     * Normalizes and SHA-256 hashes user identifiers server-side before forwarding to the ad network. Raw PII is never stored or logged. Requires `consentConfirmed: true` and `customerFileSource`. Needs ads:manage or ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    addAudienceUsers<ThrowOnError extends boolean = false>(options: Options<AdsTargetingAddAudienceUsersData, ThrowOnError>): RequestResult<AdsTargetingAddAudienceUsersResponses, AdsTargetingAddAudienceUsersErrors, ThrowOnError>;
    /**
     * Upload companies to a matched company audience
     *
     * Uploads B2B company identifiers (name, domain, LinkedIn org URN, stock symbol, country) into a matched company audience. Needs ads:manage or ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    addAudienceCompanies<ThrowOnError extends boolean = false>(options: Options<AdsTargetingAddAudienceCompaniesData, ThrowOnError>): RequestResult<AdsTargetingAddAudienceCompaniesResponses, AdsTargetingAddAudienceCompaniesErrors, ThrowOnError>;
    /**
     * List saved audiences
     *
     * Lists reusable saved targeting audiences on a connected ad account. Needs ads:read.
     */
    listSavedAudiences<ThrowOnError extends boolean = false>(options: Options<AdsTargetingListSavedAudiencesData, ThrowOnError>): RequestResult<AdsTargetingListSavedAudiencesResponses, AdsTargetingListSavedAudiencesErrors, ThrowOnError>;
}
export declare class AdsLeads extends HeyApiClient {
    /**
     * List lead generation forms
     *
     * Lists native lead forms on a connected ad account or page, 50 a page unless `limit` says otherwise. Needs ads:read.
     */
    listLeadForms<ThrowOnError extends boolean = false>(options: Options<AdsLeadsListLeadFormsData, ThrowOnError>): RequestResult<AdsLeadsListLeadFormsResponses, AdsLeadsListLeadFormsErrors, ThrowOnError>;
    /**
     * Create a lead generation form
     *
     * Creates a native lead generation form on a page or organization. Needs ads:manage or ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    createLeadForm<ThrowOnError extends boolean = false>(options: Options<AdsLeadsCreateLeadFormData, ThrowOnError>): RequestResult<AdsLeadsCreateLeadFormResponses, AdsLeadsCreateLeadFormErrors, ThrowOnError>;
    /**
     * Delete or archive a lead generation form
     *
     * Archives or deletes a lead generation form at its ad network. Needs ads:manage or ads:spend.
     */
    deleteLeadForm<ThrowOnError extends boolean = false>(options: Options<AdsLeadsDeleteLeadFormData, ThrowOnError>): RequestResult<AdsLeadsDeleteLeadFormResponses, AdsLeadsDeleteLeadFormErrors, ThrowOnError>;
    /**
     * Get a lead generation form
     *
     * Reads one lead generation form from its ad network. Needs ads:read.
     */
    getLeadForm<ThrowOnError extends boolean = false>(options: Options<AdsLeadsGetLeadFormData, ThrowOnError>): RequestResult<AdsLeadsGetLeadFormResponses, AdsLeadsGetLeadFormErrors, ThrowOnError>;
    /**
     * List leads for a form
     *
     * Reads submitted leads for one lead generation form live from the ad network, overlaid with workspace CRM status metadata. Needs ads:read.
     */
    listFormLeads<ThrowOnError extends boolean = false>(options: Options<AdsLeadsListFormLeadsData, ThrowOnError>): RequestResult<AdsLeadsListFormLeadsResponses, AdsLeadsListFormLeadsErrors, ThrowOnError>;
    /**
     * Create a synthetic test lead
     *
     * Creates a test lead on a lead generation form and emits a PII-free `lead.received` webhook event. Needs ads:manage or ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    createTestLead<ThrowOnError extends boolean = false>(options: Options<AdsLeadsCreateTestLeadData, ThrowOnError>): RequestResult<AdsLeadsCreateTestLeadResponses, AdsLeadsCreateTestLeadErrors, ThrowOnError>;
    /**
     * Delete a test lead
     *
     * Deletes a test lead from its ad network. Needs ads:manage or ads:spend.
     */
    deleteTestLead<ThrowOnError extends boolean = false>(options: Options<AdsLeadsDeleteTestLeadData, ThrowOnError>): RequestResult<AdsLeadsDeleteTestLeadResponses, AdsLeadsDeleteTestLeadErrors, ThrowOnError>;
    /**
     * List leads
     *
     * Lists leads across a form or ad on a connected ad account, overlaid with workspace CRM status metadata. Needs ads:read.
     */
    listLeads<ThrowOnError extends boolean = false>(options: Options<AdsLeadsListLeadsData, ThrowOnError>): RequestResult<AdsLeadsListLeadsResponses, AdsLeadsListLeadsErrors, ThrowOnError>;
    /**
     * Delete a lead
     *
     * Deletes a lead at the ad network and removes its workspace CRM metadata. Needs ads:manage or ads:spend.
     */
    deleteLead<ThrowOnError extends boolean = false>(options: Options<AdsLeadsDeleteLeadData, ThrowOnError>): RequestResult<AdsLeadsDeleteLeadResponses, AdsLeadsDeleteLeadErrors, ThrowOnError>;
    /**
     * Update lead CRM metadata
     *
     * Updates a lead's workspace CRM status or notes without storing lead PII in Peal event history. Needs ads:manage or ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    updateLead<ThrowOnError extends boolean = false>(options: Options<AdsLeadsUpdateLeadData, ThrowOnError>): RequestResult<AdsLeadsUpdateLeadResponses, AdsLeadsUpdateLeadErrors, ThrowOnError>;
    /**
     * Create a Click-to-Message ad
     *
     * Creates a Click-to-WhatsApp, Click-to-Messenger, or Click-to-Instagram-Direct campaign, ad set, and ad atomically under the account's spending ceiling (created PAUSED by default). Needs ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    createMessagingAd<ThrowOnError extends boolean = false>(options: Options<AdsLeadsCreateMessagingAdData, ThrowOnError>): RequestResult<AdsLeadsCreateMessagingAdResponses, AdsLeadsCreateMessagingAdErrors, ThrowOnError>;
    /**
     * Create a Click-to-Call ad
     *
     * Creates a Click-to-Call campaign, ad set, and ad atomically under the account's spending ceiling (created PAUSED by default). Needs ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    createCallAd<ThrowOnError extends boolean = false>(options: Options<AdsLeadsCreateCallAdData, ThrowOnError>): RequestResult<AdsLeadsCreateCallAdResponses, AdsLeadsCreateCallAdErrors, ThrowOnError>;
    /**
     * Get tracking tags assigned to an ad
     *
     * Reads the conversion pixels / tracking tag ids assigned to an ad. Needs ads:read.
     */
    getAdTrackingTags<ThrowOnError extends boolean = false>(options: Options<AdsLeadsGetAdTrackingTagsData, ThrowOnError>): RequestResult<AdsLeadsGetAdTrackingTagsResponses, AdsLeadsGetAdTrackingTagsErrors, ThrowOnError>;
    /**
     * Assign tracking tags to an ad
     *
     * Sets the conversion pixels / tracking tags attached to an ad. Needs ads:manage or ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    updateAdTrackingTags<ThrowOnError extends boolean = false>(options: Options<AdsLeadsUpdateAdTrackingTagsData, ThrowOnError>): RequestResult<AdsLeadsUpdateAdTrackingTagsResponses, AdsLeadsUpdateAdTrackingTagsErrors, ThrowOnError>;
}
export declare class TrackingTags extends HeyApiClient {
    /**
     * List tracking tags for a social account
     *
     * Lists pixels / conversion tracking tags available on the ad account tied to a social account. Needs ads:read.
     */
    listTrackingTags<ThrowOnError extends boolean = false>(options: Options<TrackingTagsListTrackingTagsData, ThrowOnError>): RequestResult<TrackingTagsListTrackingTagsResponses, TrackingTagsListTrackingTagsErrors, ThrowOnError>;
    /**
     * Create a tracking tag
     *
     * Creates a new pixel or conversion tracking tag on the connected ad account. Needs ads:manage or ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    createTrackingTag<ThrowOnError extends boolean = false>(options: Options<TrackingTagsCreateTrackingTagData, ThrowOnError>): RequestResult<TrackingTagsCreateTrackingTagResponses, TrackingTagsCreateTrackingTagErrors, ThrowOnError>;
    /**
     * Update a tracking tag
     *
     * Updates a pixel / tracking tag's name or automatic matching settings. Needs ads:manage or ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    updateTrackingTag<ThrowOnError extends boolean = false>(options: Options<TrackingTagsUpdateTrackingTagData, ThrowOnError>): RequestResult<TrackingTagsUpdateTrackingTagResponses, TrackingTagsUpdateTrackingTagErrors, ThrowOnError>;
    /**
     * Get tracking tag diagnostics
     *
     * Reads health checks and delivery diagnostics for a tracking tag / pixel. Needs ads:read.
     */
    getTrackingTagDiagnostics<ThrowOnError extends boolean = false>(options: Options<TrackingTagsGetTrackingTagDiagnosticsData, ThrowOnError>): RequestResult<TrackingTagsGetTrackingTagDiagnosticsResponses, TrackingTagsGetTrackingTagDiagnosticsErrors, ThrowOnError>;
    /**
     * Get tracking tag stats
     *
     * Reads aggregated conversion event counts for a tracking tag. Needs ads:read.
     */
    getTrackingTagStats<ThrowOnError extends boolean = false>(options: Options<TrackingTagsGetTrackingTagStatsData, ThrowOnError>): RequestResult<TrackingTagsGetTrackingTagStatsResponses, TrackingTagsGetTrackingTagStatsErrors, ThrowOnError>;
    /**
     * Get recent events on a tracking tag
     *
     * Lists distinct conversion events recently observed on a tracking tag. Needs ads:read.
     */
    getTrackingTagEvents<ThrowOnError extends boolean = false>(options: Options<TrackingTagsGetTrackingTagEventsData, ThrowOnError>): RequestResult<TrackingTagsGetTrackingTagEventsResponses, TrackingTagsGetTrackingTagEventsErrors, ThrowOnError>;
}
export declare class ConversionEvents extends HeyApiClient {
    /**
     * Send server-side conversion events
     *
     * Deduplicates conversion events by `eventId`, normalizes and SHA-256 hashes all customer PII server-side before leaving Peal, forwards to Meta/Google/LinkedIn/TikTok/etc. (supporting `testEventCode`), and returns Event Match Quality feedback. Needs ads:manage or ads:spend. The SDK does not send this request again by itself after a timeout or a `5xx`: the ad network may have acted on the first request, and running it again could act twice. Read what is there before you send it again.
     */
    sendConversionEvents<ThrowOnError extends boolean = false>(options: Options<ConversionEventsSendConversionEventsData, ThrowOnError>): RequestResult<ConversionEventsSendConversionEventsResponses, ConversionEventsSendConversionEventsErrors, ThrowOnError>;
}
export declare class Comments extends HeyApiClient {
    /**
     * List commented posts
     *
     * Lists the workspace's commented posts and threads, newest first, 30 a page unless `limit` says otherwise. Filter by `socialAccountId`, `platform`, `minComments`, `since`, or `status` (`open`/`archived`). Includes `partialFailures` when any matching account needs reconnect. Needs `inbox:read`.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<CommentsListData, ThrowOnError>): RequestResult<CommentsListResponses, CommentsListErrors, ThrowOnError>;
    /**
     * List comments on a post
     *
     * Lists comments and nested replies under one post, with author info, moderation state, outgoing reply statuses, and per-comment capabilities (`canReply`, `canHide`, `canDelete`, `canPrivateReply`). Needs `inbox:read`.
     */
    get<ThrowOnError extends boolean = false>(options: Options<CommentsGetData, ThrowOnError>): RequestResult<CommentsGetResponses, CommentsGetErrors, ThrowOnError>;
    /**
     * Reply to a comment or post a top-level comment
     *
     * Replies to a comment when `commentId` is provided, or posts a top-level comment on the post when omitted. Uses at-most-once delivery with `Idempotency-Key` support and optional Facebook photo attachments (`attachmentUrl`). Needs `inbox:reply`.
     */
    reply<ThrowOnError extends boolean = false>(options: Options<CommentsReplyData, ThrowOnError>): RequestResult<CommentsReplyResponses, CommentsReplyErrors, ThrowOnError>;
    /**
     * Unhide a comment
     *
     * Shows a previously hidden comment again on platforms that support hiding. Needs `inbox:reply`.
     */
    unhide<ThrowOnError extends boolean = false>(options: Options<CommentsUnhideData, ThrowOnError>): RequestResult<CommentsUnhideResponses, CommentsUnhideErrors, ThrowOnError>;
    /**
     * Hide a comment
     *
     * Hides a comment on platforms that support hiding. Idempotent if the comment is already hidden. Needs `inbox:reply`.
     */
    hide<ThrowOnError extends boolean = false>(options: Options<CommentsHideData, ThrowOnError>): RequestResult<CommentsHideResponses, CommentsHideErrors, ThrowOnError>;
    /**
     * Delete a comment
     *
     * Deletes a comment on platforms that permit apps to delete it (any comment on Instagram, Facebook, LinkedIn organization pages, and TikTok; own comments on X, Threads, YouTube, Bluesky, and Mastodon). Needs `inbox:reply`.
     */
    remove<ThrowOnError extends boolean = false>(options: Options<CommentsRemoveData, ThrowOnError>): RequestResult<CommentsRemoveResponses, CommentsRemoveErrors, ThrowOnError>;
    /**
     * Unlike a comment
     *
     * Removes the connected social account's like from a comment. Idempotent if not liked. Needs `inbox:reply`.
     */
    unlike<ThrowOnError extends boolean = false>(options: Options<CommentsUnlikeData, ThrowOnError>): RequestResult<CommentsUnlikeResponses, CommentsUnlikeErrors, ThrowOnError>;
    /**
     * Like a comment
     *
     * Likes a comment on platforms that support comment likes (Instagram via Facebook Login, Facebook, X, LinkedIn, Bluesky, TikTok). Idempotent if already liked. Needs `inbox:reply`.
     */
    like<ThrowOnError extends boolean = false>(options: Options<CommentsLikeData, ThrowOnError>): RequestResult<CommentsLikeResponses, CommentsLikeErrors, ThrowOnError>;
    /**
     * Unpin a comment
     *
     * Unpins a previously pinned comment on TikTok Business. Idempotent if not pinned. Needs `inbox:reply`.
     */
    unpin<ThrowOnError extends boolean = false>(options: Options<CommentsUnpinData, ThrowOnError>): RequestResult<CommentsUnpinResponses, CommentsUnpinErrors, ThrowOnError>;
    /**
     * Pin a comment
     *
     * Pins a top-level comment to the top of a post on TikTok Business. Idempotent if already pinned. Returns `pin_unavailable` (409) on platforms without a pin API. Needs `inbox:reply`.
     */
    pin<ThrowOnError extends boolean = false>(options: Options<CommentsPinData, ThrowOnError>): RequestResult<CommentsPinResponses, CommentsPinErrors, ThrowOnError>;
    /**
     * Set YouTube comment moderation status
     *
     * Sets a YouTube comment's explicit moderation status (`published`, `heldForReview`, or `rejected`). Returns `moderation_unavailable` (409) on non-YouTube platforms. Needs `inbox:reply`.
     */
    setModerationStatus<ThrowOnError extends boolean = false>(options: Options<CommentsSetModerationStatusData, ThrowOnError>): RequestResult<CommentsSetModerationStatusResponses, CommentsSetModerationStatusErrors, ThrowOnError>;
    /**
     * Send a private reply to a comment author
     *
     * Sends a one-time private message to a comment's author on Instagram or Facebook Pages within the 7-day window. Returns deterministic 409 errors (`private_reply_exists`, `private_reply_not_possible`, `messages_off`) when already sent, outside the window, or messaging is off. Needs `messages:send`.
     */
    privateReply<ThrowOnError extends boolean = false>(options: Options<CommentsPrivateReplyData, ThrowOnError>): RequestResult<CommentsPrivateReplyResponses, CommentsPrivateReplyErrors, ThrowOnError>;
    /**
     * Reopen an archived comment
     *
     * Reopens a previously archived comment in the workspace inbox. Needs `inbox:reply`.
     */
    reopen<ThrowOnError extends boolean = false>(options: Options<CommentsReopenData, ThrowOnError>): RequestResult<CommentsReopenResponses, CommentsReopenErrors, ThrowOnError>;
    /**
     * Archive a comment
     *
     * Marks a comment as archived in the workspace inbox. Needs `inbox:reply`.
     */
    archive<ThrowOnError extends boolean = false>(options: Options<CommentsArchiveData, ThrowOnError>): RequestResult<CommentsArchiveResponses, CommentsArchiveErrors, ThrowOnError>;
    /**
     * Confirm an unconfirmed reply
     *
     * Settles a public or private reply left in `unconfirmed` state after an ambiguous platform response. Set `found: true` if the reply landed on the platform, or `found: false` to mark it failed and refund its allowance. Pass `commentId: "post"` to confirm an unconfirmed top-level post comment. Needs `inbox:reply` (or `messages:send` when `private: true`).
     */
    confirm<ThrowOnError extends boolean = false>(options: Options<CommentsConfirmData, ThrowOnError>): RequestResult<CommentsConfirmResponses, CommentsConfirmErrors, ThrowOnError>;
}
export declare class CommentAutomations extends HeyApiClient {
    /**
     * List comment automations
     *
     * Lists active and paused comment automations in the workspace, oldest first, with optional filters by `socialAccountId`, `postId`, or `status`. Needs inbox:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<CommentAutomationsListData, ThrowOnError>): RequestResult<CommentAutomationsListResponses, CommentAutomationsListErrors, ThrowOnError>;
    /**
     * Create a comment automation
     *
     * Creates and activates a keyword-driven comment automation that sends automated DMs (Instagram and Facebook) and/or public comment replies (Instagram, Facebook, TikTok, Threads, LinkedIn, YouTube, Mastodon). Supports Instagram `comment`, `story_reply`, `story_mention`, and `live_comment` triggers. Only events written after creation may fire. Refuses DM fields on reply-only platforms with `400`. Needs inbox:reply.
     */
    create<ThrowOnError extends boolean = false>(options: Options<CommentAutomationsCreateData, ThrowOnError>): RequestResult<CommentAutomationsCreateResponses, CommentAutomationsCreateErrors, ThrowOnError>;
    /**
     * Delete a comment automation
     *
     * Permanently stops a comment automation and frees its slot toward the workspace limit. Existing execution logs remain readable. Needs inbox:reply.
     */
    delete<ThrowOnError extends boolean = false>(options: Options<CommentAutomationsDeleteData, ThrowOnError>): RequestResult<CommentAutomationsDeleteResponses, CommentAutomationsDeleteErrors, ThrowOnError>;
    /**
     * Get a comment automation
     *
     * Returns one comment automation's configuration, runtime status, daily reply count, and short-link click summary. Needs inbox:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<CommentAutomationsGetData, ThrowOnError>): RequestResult<CommentAutomationsGetResponses, CommentAutomationsGetErrors, ThrowOnError>;
    /**
     * Update a comment automation
     *
     * Updates a live or paused comment automation's keywords, match mode, DM payload, comment reply variations, `publicReplyPolicy`, or `repeatPolicy`. Omitted fields remain unchanged. Needs inbox:reply.
     */
    update<ThrowOnError extends boolean = false>(options: Options<CommentAutomationsUpdateData, ThrowOnError>): RequestResult<CommentAutomationsUpdateResponses, CommentAutomationsUpdateErrors, ThrowOnError>;
    /**
     * Pause a comment automation
     *
     * Pauses a live comment automation. Comments written while paused will never fire, even after the automation is resumed. Needs inbox:reply.
     */
    pause<ThrowOnError extends boolean = false>(options: Options<CommentAutomationsPauseData, ThrowOnError>): RequestResult<CommentAutomationsPauseResponses, CommentAutomationsPauseErrors, ThrowOnError>;
    /**
     * Resume a comment automation
     *
     * Resumes a paused comment automation, advancing `answersFrom` to now so comments posted during the pause never trigger. Needs inbox:reply.
     */
    resume<ThrowOnError extends boolean = false>(options: Options<CommentAutomationsResumeData, ThrowOnError>): RequestResult<CommentAutomationsResumeResponses, CommentAutomationsResumeErrors, ThrowOnError>;
    /**
     * List comment automation logs and misses
     *
     * Returns matched execution entries (filterable by `status`: `pending`, `sent`, `failed`, `skipped`, `gated`) alongside recent non-matching comment samples (`misses`, zero author PII) and short-link click counts. Needs inbox:read.
     */
    logs<ThrowOnError extends boolean = false>(options: Options<CommentAutomationsLogsData, ThrowOnError>): RequestResult<CommentAutomationsLogsResponses, CommentAutomationsLogsErrors, ThrowOnError>;
}
export declare class InboxPosts extends HeyApiClient {
    /**
     * Unlike a post
     *
     * Removes the connected social account's like from a post. Idempotent if not liked. Needs `inbox:reply`.
     */
    unlike<ThrowOnError extends boolean = false>(options: Options<InboxPostsUnlikeData, ThrowOnError>): RequestResult<InboxPostsUnlikeResponses, InboxPostsUnlikeErrors, ThrowOnError>;
    /**
     * Like a post
     *
     * Likes a post on platforms that support post likes (Instagram via Facebook Login, Facebook, X, LinkedIn, Bluesky). Accepts a thread id, Peal post id, or external post (`platformPostId` + `socialAccountId`). Needs `inbox:reply`.
     */
    like<ThrowOnError extends boolean = false>(options: Options<InboxPostsLikeData, ThrowOnError>): RequestResult<InboxPostsLikeResponses, InboxPostsLikeErrors, ThrowOnError>;
}
export declare class AdComments extends HeyApiClient {
    /**
     * List comments on an ad
     *
     * Lists comments and nested replies on a paid ad creative (such as a Meta ad). Resolves and attaches the ad creative's underlying post on demand when an ad account is connected. Needs `inbox:read`.
     */
    list<ThrowOnError extends boolean = false>(options: Options<AdCommentsListData, ThrowOnError>): RequestResult<AdCommentsListResponses, AdCommentsListErrors, ThrowOnError>;
    /**
     * Reply to an ad comment or comment on an ad
     *
     * Replies to a comment on a paid ad when `commentId` is provided, or posts a top-level comment on the ad creative when omitted. Uses at-most-once delivery with `Idempotency-Key` support. Needs `inbox:reply`.
     */
    reply<ThrowOnError extends boolean = false>(options: Options<AdCommentsReplyData, ThrowOnError>): RequestResult<AdCommentsReplyResponses, AdCommentsReplyErrors, ThrowOnError>;
    /**
     * Delete an ad comment
     *
     * Deletes a comment on a paid ad creative where supported by the platform. Needs `inbox:reply`.
     */
    delete<ThrowOnError extends boolean = false>(options: Options<AdCommentsDeleteData, ThrowOnError>): RequestResult<AdCommentsDeleteResponses, AdCommentsDeleteErrors, ThrowOnError>;
}
export declare class Messages extends HeyApiClient {
    /**
     * List direct conversations
     *
     * Lists the workspace's direct message conversations, most recently active first, 30 a page unless `limit` says otherwise. Filter by `socialAccountId`, `platform`, `status`, `unread`, `updatedSince`, or `folder` (`inbox`/`requests`). Includes `partialFailures` for accounts needing reconnect. Needs `messages:read`.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<MessagesListData, ThrowOnError>): RequestResult<MessagesListResponses, MessagesListErrors, ThrowOnError>;
    /**
     * Start an outbound conversation
     *
     * Starts a new direct conversation with a recipient (`participantId` or `participantUsername`) and sends the opening message on platforms that allow initiating conversations (or via an approved template on WhatsApp Business). Strictly refuses cold starts on Meta (Instagram/Facebook) with `WindowClosed`. Meters `outboundMessages` and supports `Idempotency-Key`. Needs `messages:send`.
     */
    create<ThrowOnError extends boolean = false>(options: Options<MessagesCreateData, ThrowOnError>): RequestResult<MessagesCreateResponses, MessagesCreateErrors, ThrowOnError>;
    /**
     * Search direct conversations
     *
     * Searches the workspace's direct conversations by participant handle, display name, or stored message text, with all list filters and cursor pagination. Needs `messages:read`.
     */
    search<ThrowOnError extends boolean = false>(options: Options<MessagesSearchData, ThrowOnError>): RequestResult<MessagesSearchResponses, MessagesSearchErrors, ThrowOnError>;
    /**
     * Get unread conversation count
     *
     * Returns the total number of unread direct conversations in the workspace and a breakdown per social account, optionally filtered by `socialAccountId` or `platform`. Needs `messages:read`.
     */
    unreadCount<ThrowOnError extends boolean = false>(options?: Options<MessagesUnreadCountData, ThrowOnError>): RequestResult<MessagesUnreadCountResponses, MessagesUnreadCountErrors, ThrowOnError>;
    /**
     * Delete a direct conversation
     *
     * Deletes a direct conversation and its stored messages from Peal's inbox. Needs `messages:send`.
     */
    delete<ThrowOnError extends boolean = false>(options: Options<MessagesDeleteData, ThrowOnError>): RequestResult<MessagesDeleteResponses, MessagesDeleteErrors, ThrowOnError>;
    /**
     * Get a direct conversation
     *
     * Returns one direct conversation's participants, unread state, reply window, capabilities, and Peal outgoing message statuses. Needs `messages:read`.
     */
    get<ThrowOnError extends boolean = false>(options: Options<MessagesGetData, ThrowOnError>): RequestResult<MessagesGetResponses, MessagesGetErrors, ThrowOnError>;
    /**
     * Update a conversation's status
     *
     * Archives (`archived`) or reopens (`active`) a direct conversation in Peal's inbox. Needs `messages:send`.
     */
    update<ThrowOnError extends boolean = false>(options: Options<MessagesUpdateData, ThrowOnError>): RequestResult<MessagesUpdateResponses, MessagesUpdateErrors, ThrowOnError>;
    /**
     * Accept a message request
     *
     * Accepts a direct message request conversation, moving it from `requests` to `inbox` (and notifying the platform where supported). Needs `messages:send`. The SDK does not send this request again by itself after a timeout or a `5xx`: where the platform takes part, it may have accepted the request before the failure, and sending it again asks it a second time. Read what is there before you send it again.
     */
    accept<ThrowOnError extends boolean = false>(options: Options<MessagesAcceptData, ThrowOnError>): RequestResult<MessagesAcceptResponses, MessagesAcceptErrors, ThrowOnError>;
    /**
     * Send a typing indicator
     *
     * Sends a live typing indicator (`active: true` or `false`) in a direct conversation where the platform supports it (for example, Instagram and Facebook Send API). Needs `messages:send`.
     */
    typing<ThrowOnError extends boolean = false>(options: Options<MessagesTypingData, ThrowOnError>): RequestResult<MessagesTypingResponses, MessagesTypingErrors, ThrowOnError>;
    /**
     * Pass or take Meta thread control
     *
     * Invokes Meta's Handover Protocol (`pass` or `take` thread control) for an Instagram or Facebook Messenger conversation. Needs `messages:send`. The SDK does not send this request again by itself after a timeout or a `5xx`: Meta may have passed or taken the thread before the failure, and sending it again asks it a second time. Read what is there before you send it again.
     */
    threadControl<ThrowOnError extends boolean = false>(options: Options<MessagesThreadControlData, ThrowOnError>): RequestResult<MessagesThreadControlResponses, MessagesThreadControlErrors, ThrowOnError>;
    /**
     * List messages in a conversation
     *
     * Lists messages in one direct conversation, newest first, 30 a page unless `limit` says otherwise, along with conversation metadata and Peal outgoing delivery statuses. Needs `messages:read`.
     */
    listMessages<ThrowOnError extends boolean = false>(options: Options<MessagesListMessagesData, ThrowOnError>): RequestResult<MessagesListMessagesResponses, MessagesListMessagesErrors, ThrowOnError>;
    /**
     * Send a direct message
     *
     * Sends a text, media attachment, or interactive direct message (buttons, quick replies, or generic template cards on Instagram and Facebook) in an existing conversation with at-most-once delivery, `Idempotency-Key` deduplication, strict per-platform payload validation, and reply window enforcement. Meters one `outboundMessages` unit when sent. Needs `messages:send`.
     */
    send<ThrowOnError extends boolean = false>(options: Options<MessagesSendData, ThrowOnError>): RequestResult<MessagesSendResponses, MessagesSendErrors, ThrowOnError>;
    /**
     * Resolve a message attachment
     *
     * Resolves metadata and a download URL for an inbound or outbound message attachment at `{index}`. Never exposes attachments in webhooks; requires authenticated `messages:read` access.
     */
    getAttachment<ThrowOnError extends boolean = false>(options: Options<MessagesGetAttachmentData, ThrowOnError>): RequestResult<MessagesGetAttachmentResponses, MessagesGetAttachmentErrors, ThrowOnError>;
    /**
     * Confirm an unconfirmed direct message
     *
     * Settles a direct message whose network delivery outcome was `unconfirmed`. Pass `found: true` if the message appeared on the platform, or `found: false` if it never went out (returning its `outboundMessages` unit). Needs `messages:send`.
     */
    confirm<ThrowOnError extends boolean = false>(options: Options<MessagesConfirmData, ThrowOnError>): RequestResult<MessagesConfirmResponses, MessagesConfirmErrors, ThrowOnError>;
    /**
     * Mark a conversation read
     *
     * Marks a direct conversation read in Peal until another participant sends a new message. Idempotent when already read. Needs `messages:read`.
     */
    markRead<ThrowOnError extends boolean = false>(options: Options<MessagesMarkReadData, ThrowOnError>): RequestResult<MessagesMarkReadResponses, MessagesMarkReadErrors, ThrowOnError>;
    /**
     * Remove a reaction from a message
     *
     * Removes a previously added emoji reaction from a direct message where supported. Needs `messages:send`.
     */
    removeReaction<ThrowOnError extends boolean = false>(options: Options<MessagesRemoveReactionData, ThrowOnError>): RequestResult<MessagesRemoveReactionResponses, MessagesRemoveReactionErrors, ThrowOnError>;
    /**
     * Add a reaction to a message
     *
     * Adds an emoji reaction to a direct message where the platform supports live reactions (Instagram, Facebook, Telegram, Slack). Needs `messages:send`. The SDK does not send this request again by itself after a timeout or a `5xx`: the platform may have added the reaction before the failure, and sending it again asks it a second time. Read what is there before you send it again.
     */
    addReaction<ThrowOnError extends boolean = false>(options: Options<MessagesAddReactionData, ThrowOnError>): RequestResult<MessagesAddReactionResponses, MessagesAddReactionErrors, ThrowOnError>;
    /**
     * Delete a direct message
     *
     * Deletes or unsends a direct message on the platform where supported and removes it from Peal's store. Needs `messages:send`.
     */
    deleteMessage<ThrowOnError extends boolean = false>(options: Options<MessagesDeleteMessageData, ThrowOnError>): RequestResult<MessagesDeleteMessageResponses, MessagesDeleteMessageErrors, ThrowOnError>;
    /**
     * Edit a direct message
     *
     * Edits a sent direct message's text in place where the platform supports message editing (for example, Mastodon, Telegram, Slack). Needs `messages:send`. The SDK does not send this request again by itself after a timeout or a `5xx`: the platform may have edited the message before the failure, and sending it again asks it to edit it a second time. Read what is there before you send it again.
     */
    editMessage<ThrowOnError extends boolean = false>(options: Options<MessagesEditMessageData, ThrowOnError>): RequestResult<MessagesEditMessageResponses, MessagesEditMessageErrors, ThrowOnError>;
}
export declare class Reviews extends HeyApiClient {
    /**
     * List reviews
     *
     * Lists the workspace's reviews and recommendations across Google Business Profile locations and Facebook Pages, most recently updated first, 30 a page unless `limit` says otherwise. Filter by `minRating`, `maxRating`, `hasReply`, `platform`, `socialAccountId`, or `status` (`active`/`archived`). Needs `inbox:read`.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<ReviewsListData, ThrowOnError>): RequestResult<ReviewsListResponses, ReviewsListErrors, ThrowOnError>;
    /**
     * Get a review
     *
     * Returns one review or recommendation with its rating/polarity, current platform reply, Peal delivery history, and archive state. Needs `inbox:read`.
     */
    get<ThrowOnError extends boolean = false>(options: Options<ReviewsGetData, ThrowOnError>): RequestResult<ReviewsGetResponses, ReviewsGetErrors, ThrowOnError>;
    /**
     * Delete a review reply
     *
     * Deletes the business's current reply from a review on the platform. Requires an in-person member session with `inbox:reply`. Supports `Idempotency-Key`.
     */
    deleteReply<ThrowOnError extends boolean = false>(options: Options<ReviewsDeleteReplyData, ThrowOnError>): RequestResult<ReviewsDeleteReplyResponses, ReviewsDeleteReplyErrors, ThrowOnError>;
    /**
     * Reply to a review
     *
     * Posts or replaces the business's reply to a review. Requires an in-person member session with `inbox:reply` (Google Business Profile policy forbids automated/API-key review replies). Supports `Idempotency-Key`.
     */
    reply<ThrowOnError extends boolean = false>(options: Options<ReviewsReplyData, ThrowOnError>): RequestResult<ReviewsReplyResponses, ReviewsReplyErrors, ThrowOnError>;
    /**
     * Archive a review
     *
     * Marks a review as archived so it no longer appears among active waiting reviews. Idempotent. Needs `inbox:reply`.
     */
    archive<ThrowOnError extends boolean = false>(options: Options<ReviewsArchiveData, ThrowOnError>): RequestResult<ReviewsArchiveResponses, ReviewsArchiveErrors, ThrowOnError>;
    /**
     * Reopen a review
     *
     * Brings an archived review back to `active` status. Idempotent. Needs `inbox:reply`.
     */
    reopen<ThrowOnError extends boolean = false>(options: Options<ReviewsReopenData, ThrowOnError>): RequestResult<ReviewsReopenResponses, ReviewsReopenErrors, ThrowOnError>;
}
export declare class Mentions extends HeyApiClient {
    /**
     * List inbox mentions
     *
     * Returns a cursor-paginated list of public brand mentions and tags across connected Instagram, Facebook Page, and LinkedIn Organization Page accounts. Pass `refresh=true` to pull fresh mentions from the platforms first. Reading mentions never meters outbound messages.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<MentionsListData, ThrowOnError>): RequestResult<MentionsListResponses, MentionsListErrors, ThrowOnError>;
    /**
     * Reply to an inbox mention
     *
     * Publishes a public reply to a brand mention on Instagram, Facebook Pages, or LinkedIn Organization Pages. Supply either a stored `mentionId` or an explicit `socialAccountId` with `mediaId`/`commentId`. Returns `400 PlatformNotSupported` on unsupported platforms. The SDK does not send this request again by itself after a timeout or a `5xx`: the platform may have published the reply before the failure, and sending it again could publish it twice. Read what is there before you send it again.
     */
    reply<ThrowOnError extends boolean = false>(options: Options<MentionsReplyData, ThrowOnError>): RequestResult<MentionsReplyResponses, MentionsReplyErrors, ThrowOnError>;
}
export declare class Labels extends HeyApiClient {
    /**
     * List Messenger Page labels
     *
     * Lists all custom Messenger labels configured on a connected Facebook Page. Returns `400 PlatformNotSupported` (`platformNotSupported`) on all other platforms. Needs `messages:read`.
     */
    list<ThrowOnError extends boolean = false>(options: Options<LabelsListData, ThrowOnError>): RequestResult<LabelsListResponses, LabelsListErrors, ThrowOnError>;
    /**
     * Create a Messenger Page label
     *
     * Creates a new custom label on a connected Facebook Page. Returns `400 PlatformNotSupported` (`platformNotSupported`) on all other platforms. Needs `messages:send`. The SDK does not send this request again by itself after a timeout or a `5xx`: Facebook may have created the label before the failure, and sending it again could create a second one. Read what is there before you send it again.
     */
    create<ThrowOnError extends boolean = false>(options: Options<LabelsCreateData, ThrowOnError>): RequestResult<LabelsCreateResponses, LabelsCreateErrors, ThrowOnError>;
    /**
     * Delete a Messenger Page label
     *
     * Deletes a custom label from a connected Facebook Page. Returns `400 PlatformNotSupported` (`platformNotSupported`) on all other platforms. Needs `messages:send`.
     */
    delete<ThrowOnError extends boolean = false>(options: Options<LabelsDeleteData, ThrowOnError>): RequestResult<LabelsDeleteResponses, LabelsDeleteErrors, ThrowOnError>;
    /**
     * List labels on a Messenger conversation
     *
     * Returns all Messenger custom labels attached to a Facebook Messenger conversation's participant. Returns `400 PlatformNotSupported` (`platformNotSupported`) on non-Facebook conversations. Needs `messages:read`.
     */
    listForConversation<ThrowOnError extends boolean = false>(options: Options<LabelsListForConversationData, ThrowOnError>): RequestResult<LabelsListForConversationResponses, LabelsListForConversationErrors, ThrowOnError>;
    /**
     * Assign a label to a Messenger conversation
     *
     * Attaches a Facebook Page custom label to a Facebook Messenger conversation's participant. Returns `400 PlatformNotSupported` (`platformNotSupported`) on non-Facebook conversations. Needs `messages:send`.
     */
    assignToConversation<ThrowOnError extends boolean = false>(options: Options<LabelsAssignToConversationData, ThrowOnError>): RequestResult<LabelsAssignToConversationResponses, LabelsAssignToConversationErrors, ThrowOnError>;
    /**
     * Remove a label from a Messenger conversation
     *
     * Detaches a Facebook Page custom label from a Facebook Messenger conversation's participant. Returns `400 PlatformNotSupported` (`platformNotSupported`) on non-Facebook conversations. Needs `messages:send`.
     */
    removeFromConversation<ThrowOnError extends boolean = false>(options: Options<LabelsRemoveFromConversationData, ThrowOnError>): RequestResult<LabelsRemoveFromConversationResponses, LabelsRemoveFromConversationErrors, ThrowOnError>;
}
export declare class Contacts extends HeyApiClient {
    /**
     * List contacts
     *
     * Lists workspace contacts with cross-channel identities, tags, consent state (`isSubscribed`), custom fields, and search/tag/platform filtering. Needs `inbox:read`.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<ContactsListData, ThrowOnError>): RequestResult<ContactsListResponses, ContactsListErrors, ThrowOnError>;
    /**
     * Create a contact
     *
     * Creates a new CRM contact with optional tags, opt-in state, linked channel identities, and custom field values. Needs `inbox:reply`.
     */
    create<ThrowOnError extends boolean = false>(options: Options<ContactsCreateData, ThrowOnError>): RequestResult<ContactsCreateResponses, ContactsCreateErrors, ThrowOnError>;
    /**
     * Autocomplete contacts
     *
     * Fast typeahead search over workspace contacts by display name, email, phone, tags, or channel handles. Needs `inbox:read`.
     */
    autocomplete<ThrowOnError extends boolean = false>(options: Options<ContactsAutocompleteData, ThrowOnError>): RequestResult<ContactsAutocompleteResponses, ContactsAutocompleteErrors, ThrowOnError>;
    /**
     * Bulk update or delete contacts
     *
     * Applies a bulk operation (`addTags`, `removeTags`, `setSubscribed`, or `delete`) to up to 200 workspace contacts at once. Needs `inbox:reply`.
     */
    bulk<ThrowOnError extends boolean = false>(options: Options<ContactsBulkData, ThrowOnError>): RequestResult<ContactsBulkResponses, ContactsBulkErrors, ThrowOnError>;
    /**
     * Delete a contact
     *
     * Deletes a contact, its linked channel references, and its custom field values from the workspace. Needs `inbox:reply`.
     */
    delete<ThrowOnError extends boolean = false>(options: Options<ContactsDeleteData, ThrowOnError>): RequestResult<ContactsDeleteResponses, ContactsDeleteErrors, ThrowOnError>;
    /**
     * Get a contact
     *
     * Returns one workspace contact with its cross-channel identities, tags, consent state, and custom field values. Needs `inbox:read`.
     */
    get<ThrowOnError extends boolean = false>(options: Options<ContactsGetData, ThrowOnError>): RequestResult<ContactsGetResponses, ContactsGetErrors, ThrowOnError>;
    /**
     * Update a contact
     *
     * Updates a contact's profile fields, tags, notes, or `isSubscribed` consent state. Needs `inbox:reply`.
     */
    update<ThrowOnError extends boolean = false>(options: Options<ContactsUpdateData, ThrowOnError>): RequestResult<ContactsUpdateResponses, ContactsUpdateErrors, ThrowOnError>;
    /**
     * List a contact's linked channels
     *
     * Returns all cross-channel platform identities linked to this contact. Needs `inbox:read`.
     */
    channels<ThrowOnError extends boolean = false>(options: Options<ContactsChannelsData, ThrowOnError>): RequestResult<ContactsChannelsResponses, ContactsChannelsErrors, ThrowOnError>;
    /**
     * Delete a contact custom field value
     *
     * Removes a custom field value from a contact. Needs `inbox:reply`.
     */
    deleteField<ThrowOnError extends boolean = false>(options: Options<ContactsDeleteFieldData, ThrowOnError>): RequestResult<ContactsDeleteFieldResponses, ContactsDeleteFieldErrors, ThrowOnError>;
    /**
     * Set a contact custom field value
     *
     * Sets a typed custom field value on a contact, validating against the workspace's field definition. Needs `inbox:reply`.
     */
    setField<ThrowOnError extends boolean = false>(options: Options<ContactsSetFieldData, ThrowOnError>): RequestResult<ContactsSetFieldResponses, ContactsSetFieldErrors, ThrowOnError>;
}
export declare class CustomFields extends HeyApiClient {
    /**
     * List custom field definitions
     *
     * Lists all CRM custom field definitions configured in the workspace. Needs `inbox:read`.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<CustomFieldsListData, ThrowOnError>): RequestResult<CustomFieldsListResponses, CustomFieldsListErrors, ThrowOnError>;
    /**
     * Create a custom field definition
     *
     * Creates a workspace custom field definition (`text`, `number`, `boolean`, `date`, or `select`). Slugs must be unique per workspace. Needs `inbox:reply`.
     */
    create<ThrowOnError extends boolean = false>(options: Options<CustomFieldsCreateData, ThrowOnError>): RequestResult<CustomFieldsCreateResponses, CustomFieldsCreateErrors, ThrowOnError>;
    /**
     * Delete a custom field definition
     *
     * Deletes a custom field definition and clears all stored values for that field across the workspace's contacts. Needs `inbox:reply`.
     */
    delete<ThrowOnError extends boolean = false>(options: Options<CustomFieldsDeleteData, ThrowOnError>): RequestResult<CustomFieldsDeleteResponses, CustomFieldsDeleteErrors, ThrowOnError>;
    /**
     * Update a custom field definition
     *
     * Updates a workspace custom field definition's label, description, or select options. Needs `inbox:reply`.
     */
    update<ThrowOnError extends boolean = false>(options: Options<CustomFieldsUpdateData, ThrowOnError>): RequestResult<CustomFieldsUpdateResponses, CustomFieldsUpdateErrors, ThrowOnError>;
}
export declare class Broadcasts extends HeyApiClient {
    /**
     * List broadcasts
     *
     * Lists messaging broadcasts in the workspace with per-status recipient counts. Reading broadcasts never meters outbound messages. Needs `messages:read`.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<BroadcastsListData, ThrowOnError>): RequestResult<BroadcastsListResponses, BroadcastsListErrors, ThrowOnError>;
    /**
     * Create a broadcast
     *
     * Creates a new draft messaging broadcast bound to one connected messaging social account. Needs `messages:send`.
     */
    create<ThrowOnError extends boolean = false>(options: Options<BroadcastsCreateData, ThrowOnError>): RequestResult<BroadcastsCreateResponses, BroadcastsCreateErrors, ThrowOnError>;
    /**
     * Delete a broadcast
     *
     * Deletes a broadcast and its recipient records (cannot delete while actively sending). Needs `messages:send`.
     */
    delete<ThrowOnError extends boolean = false>(options: Options<BroadcastsDeleteData, ThrowOnError>): RequestResult<BroadcastsDeleteResponses, BroadcastsDeleteErrors, ThrowOnError>;
    /**
     * Get a broadcast
     *
     * Returns one broadcast campaign and its current recipient counts. Needs `messages:read`.
     */
    get<ThrowOnError extends boolean = false>(options: Options<BroadcastsGetData, ThrowOnError>): RequestResult<BroadcastsGetResponses, BroadcastsGetErrors, ThrowOnError>;
    /**
     * Update a broadcast
     *
     * Updates a draft or scheduled broadcast's name, text, template, or tags. Needs `messages:send`.
     */
    update<ThrowOnError extends boolean = false>(options: Options<BroadcastsUpdateData, ThrowOnError>): RequestResult<BroadcastsUpdateResponses, BroadcastsUpdateErrors, ThrowOnError>;
    /**
     * List broadcast recipients
     *
     * Lists a broadcast's recipients and per-recipient delivery statuses (`pending`, `sending`, `sent`, `failed`, `skipped`). Never meters outbound messages. Needs `messages:read`.
     */
    listRecipients<ThrowOnError extends boolean = false>(options: Options<BroadcastsListRecipientsData, ThrowOnError>): RequestResult<BroadcastsListRecipientsResponses, BroadcastsListRecipientsErrors, ThrowOnError>;
    /**
     * Add broadcast recipients
     *
     * Adds contacts (by `contactIds` and/or `tags`) as deduplicated pending recipients. Automatically excludes contacts with `isSubscribed: false` or without a channel on the broadcast's platform. Needs `messages:send`.
     */
    addRecipients<ThrowOnError extends boolean = false>(options: Options<BroadcastsAddRecipientsData, ThrowOnError>): RequestResult<BroadcastsAddRecipientsResponses, BroadcastsAddRecipientsErrors, ThrowOnError>;
    /**
     * Send a broadcast now
     *
     * Executes idempotent, rate-limited fanout delivery across pending recipients. Re-verifies `isSubscribed`, enforces platform compliance rules (WhatsApp templates outside 24h, Meta 24h window), and meters 1 `outboundMessages` unit per sent recipient. Re-calling never double-messages already claimed or delivered contacts. Needs `messages:send`.
     */
    send<ThrowOnError extends boolean = false>(options: Options<BroadcastsSendData, ThrowOnError>): RequestResult<BroadcastsSendResponses, BroadcastsSendErrors, ThrowOnError>;
    /**
     * Schedule a broadcast
     *
     * Schedules a draft broadcast for automated delivery at `scheduledAt`. Needs `messages:send`.
     */
    schedule<ThrowOnError extends boolean = false>(options: Options<BroadcastsScheduleData, ThrowOnError>): RequestResult<BroadcastsScheduleResponses, BroadcastsScheduleErrors, ThrowOnError>;
    /**
     * Cancel a broadcast
     *
     * Cancels a draft or scheduled broadcast so it will not send. Needs `messages:send`.
     */
    cancel<ThrowOnError extends boolean = false>(options: Options<BroadcastsCancelData, ThrowOnError>): RequestResult<BroadcastsCancelResponses, BroadcastsCancelErrors, ThrowOnError>;
}
export declare class Automations extends HeyApiClient {
    /**
     * List automation templates
     *
     * Lists reusable automation templates (both workspace-owned and built-in Peal templates). Filterable by `kind` and `category`. Needs automations:read.
     */
    listTemplates<ThrowOnError extends boolean = false>(options?: Options<AutomationsListTemplatesData, ThrowOnError>): RequestResult<AutomationsListTemplatesResponses, AutomationsListTemplatesErrors, ThrowOnError>;
    /**
     * Create a reusable automation template
     *
     * Saves a parameterized workspace automation template supporting `{{key}}` overrides on install. Needs automations:manage.
     */
    createTemplate<ThrowOnError extends boolean = false>(options: Options<AutomationsCreateTemplateData, ThrowOnError>): RequestResult<AutomationsCreateTemplateResponses, AutomationsCreateTemplateErrors, ThrowOnError>;
    /**
     * Delete a workspace automation template
     *
     * Deletes a custom workspace automation template. Returns `409 BuiltInTemplateImmutable` for built-in templates. Needs automations:manage.
     */
    removeTemplate<ThrowOnError extends boolean = false>(options: Options<AutomationsRemoveTemplateData, ThrowOnError>): RequestResult<AutomationsRemoveTemplateResponses, AutomationsRemoveTemplateErrors, ThrowOnError>;
    /**
     * Get an automation template
     *
     * Returns a single built-in or workspace-owned automation template. Needs automations:read.
     */
    getTemplate<ThrowOnError extends boolean = false>(options: Options<AutomationsGetTemplateData, ThrowOnError>): RequestResult<AutomationsGetTemplateResponses, AutomationsGetTemplateErrors, ThrowOnError>;
    /**
     * Update a workspace automation template
     *
     * Updates a custom workspace automation template. Returns `409 BuiltInTemplateImmutable` for built-in Peal templates. Needs automations:manage.
     */
    updateTemplate<ThrowOnError extends boolean = false>(options: Options<AutomationsUpdateTemplateData, ThrowOnError>): RequestResult<AutomationsUpdateTemplateResponses, AutomationsUpdateTemplateErrors, ThrowOnError>;
    /**
     * Install a template across one or more targets
     *
     * Instantiates a built-in or workspace template across 1–25 targets with per-target `overrides`. Returns `201 Created` when all targets succeed or `207 Multi-Status` when one or more targets fail validation. Needs automations:manage.
     */
    installTemplate<ThrowOnError extends boolean = false>(options: Options<AutomationsInstallTemplateData, ThrowOnError>): RequestResult<AutomationsInstallTemplateResponses, AutomationsInstallTemplateErrors, ThrowOnError>;
    /**
     * Get automation safety controls
     *
     * Returns workspace global kill switch (`paused`), billing allowance pause status, default daily budget raise limit, and per-ad-account kill switches and raise caps. Needs automations:read.
     */
    controls<ThrowOnError extends boolean = false>(options?: Options<AutomationsControlsData, ThrowOnError>): RequestResult<AutomationsControlsResponses, AutomationsControlsErrors, ThrowOnError>;
    /**
     * Update global automation safety controls
     *
     * Toggles the workspace-wide automation kill switch (`paused`) or updates `defaultDailyRaiseLimitPercent`. Needs automations:controls.
     */
    updateControls<ThrowOnError extends boolean = false>(options: Options<AutomationsUpdateControlsData, ThrowOnError>): RequestResult<AutomationsUpdateControlsResponses, AutomationsUpdateControlsErrors, ThrowOnError>;
    /**
     * Update per-ad-account automation controls
     *
     * Toggles an ad account's automation kill switch (`paused`) or sets its `dailyRaiseLimitPercent` / `dailyRaiseLimitAmount`. Needs automations:controls.
     */
    updateAdAccountControls<ThrowOnError extends boolean = false>(options: Options<AutomationsUpdateAdAccountControlsData, ThrowOnError>): RequestResult<AutomationsUpdateAdAccountControlsResponses, AutomationsUpdateAdAccountControlsErrors, ThrowOnError>;
    /**
     * Backtest an ad rule specification
     *
     * Dry-runs an ad rule definition over 30–90 days of historical insights without mutating any ad account. Needs automations:read.
     */
    backtestSpec<ThrowOnError extends boolean = false>(options: Options<AutomationsBacktestSpecData, ThrowOnError>): RequestResult<AutomationsBacktestSpecResponses, AutomationsBacktestSpecErrors, ThrowOnError>;
    /**
     * Get the automations catalog
     *
     * Lists every supported trigger, schedule interval, notification channel, condition operator, fact path, and step schema. Needs automations:read.
     */
    catalog<ThrowOnError extends boolean = false>(options?: Options<AutomationsCatalogData, ThrowOnError>): RequestResult<AutomationsCatalogResponses, AutomationsCatalogErrors, ThrowOnError>;
    /**
     * List automation actions
     *
     * Lists executed automation step actions across the workspace, optionally filtered by `automationId`. Needs automations:read.
     */
    actions<ThrowOnError extends boolean = false>(options?: Options<AutomationsActionsData, ThrowOnError>): RequestResult<AutomationsActionsResponses, AutomationsActionsErrors, ThrowOnError>;
    /**
     * Preview an automation definition
     *
     * Validates and dry-runs an automation specification against provided or synthetic facts without mutating external state. Needs automations:read.
     */
    previewSpec<ThrowOnError extends boolean = false>(options: Options<AutomationsPreviewSpecData, ThrowOnError>): RequestResult<AutomationsPreviewSpecResponses, AutomationsPreviewSpecErrors, ThrowOnError>;
    /**
     * List automations
     *
     * Lists all automations in the workspace (filterable by `kind` and `status`), newest first. Needs automations:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<AutomationsListData, ThrowOnError>): RequestResult<AutomationsListResponses, AutomationsListErrors, ThrowOnError>;
    /**
     * Create an automation
     *
     * Creates an event or scheduled automation rule in the workspace. Starts as draft unless `activate: true`. Needs automations:manage.
     */
    create<ThrowOnError extends boolean = false>(options: Options<AutomationsCreateData, ThrowOnError>): RequestResult<AutomationsCreateResponses, AutomationsCreateErrors, ThrowOnError>;
    /**
     * Delete an automation
     *
     * Permanently deletes an automation rule from the workspace. Needs automations:manage.
     */
    remove<ThrowOnError extends boolean = false>(options: Options<AutomationsRemoveData, ThrowOnError>): RequestResult<AutomationsRemoveResponses, AutomationsRemoveErrors, ThrowOnError>;
    /**
     * Get an automation
     *
     * Returns one automation rule, its current `version`, lifecycle status, and specification. Needs automations:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<AutomationsGetData, ThrowOnError>): RequestResult<AutomationsGetResponses, AutomationsGetErrors, ThrowOnError>;
    /**
     * Update an automation
     *
     * Updates an automation's configuration, enforcing optimistic concurrency when `If-Match` is sent. Needs automations:manage.
     */
    update<ThrowOnError extends boolean = false>(options: Options<AutomationsUpdateData, ThrowOnError>): RequestResult<AutomationsUpdateResponses, AutomationsUpdateErrors, ThrowOnError>;
    /**
     * Activate an automation
     *
     * Activates a draft or paused automation rule. Needs automations:manage.
     */
    activate<ThrowOnError extends boolean = false>(options: Options<AutomationsActivateData, ThrowOnError>): RequestResult<AutomationsActivateResponses, AutomationsActivateErrors, ThrowOnError>;
    /**
     * Pause an automation
     *
     * Pauses an active automation rule without deleting it. Needs automations:manage.
     */
    pause<ThrowOnError extends boolean = false>(options: Options<AutomationsPauseData, ThrowOnError>): RequestResult<AutomationsPauseResponses, AutomationsPauseErrors, ThrowOnError>;
    /**
     * List automation runs
     *
     * Lists execution runs of one automation rule, newest first. Needs automations:read.
     */
    listRuns<ThrowOnError extends boolean = false>(options: Options<AutomationsListRunsData, ThrowOnError>): RequestResult<AutomationsListRunsResponses, AutomationsListRunsErrors, ThrowOnError>;
    /**
     * Get an automation run
     *
     * Returns details and step outcomes for a single automation run (zero PII). Needs automations:read.
     */
    getRun<ThrowOnError extends boolean = false>(options: Options<AutomationsGetRunData, ThrowOnError>): RequestResult<AutomationsGetRunResponses, AutomationsGetRunErrors, ThrowOnError>;
    /**
     * List automation checks
     *
     * Lists condition and schedule check evaluations for one automation rule, newest first. Needs automations:read.
     */
    listChecks<ThrowOnError extends boolean = false>(options: Options<AutomationsListChecksData, ThrowOnError>): RequestResult<AutomationsListChecksResponses, AutomationsListChecksErrors, ThrowOnError>;
    /**
     * Get a test sample payload
     *
     * Returns a recent anonymized or synthetic sample fact payload matching the automation's trigger. Needs automations:read.
     */
    testSample<ThrowOnError extends boolean = false>(options: Options<AutomationsTestSampleData, ThrowOnError>): RequestResult<AutomationsTestSampleResponses, AutomationsTestSampleErrors, ThrowOnError>;
    /**
     * Test an automation
     *
     * Dry-runs an existing automation against a supplied or sample payload without executing external mutations. Needs automations:read.
     */
    test<ThrowOnError extends boolean = false>(options: Options<AutomationsTestData, ThrowOnError>): RequestResult<AutomationsTestResponses, AutomationsTestErrors, ThrowOnError>;
    /**
     * Preview an existing automation
     *
     * Simulates what steps an existing automation would execute against provided or sample facts. Needs automations:read.
     */
    preview<ThrowOnError extends boolean = false>(options: Options<AutomationsPreviewData, ThrowOnError>): RequestResult<AutomationsPreviewResponses, AutomationsPreviewErrors, ThrowOnError>;
    /**
     * Backtest an existing ad rule
     *
     * Replays a saved automated ad rule over 30–90 days of historical insights without mutating any ad account. Needs automations:read.
     */
    backtest<ThrowOnError extends boolean = false>(options: Options<AutomationsBacktestData, ThrowOnError>): RequestResult<AutomationsBacktestResponses, AutomationsBacktestErrors, ThrowOnError>;
    /**
     * List automation approval requests
     *
     * Lists human-in-the-loop approval requests created by `approval.request` steps on this automation, newest first. Needs automations:read.
     */
    listApprovals<ThrowOnError extends boolean = false>(options: Options<AutomationsListApprovalsData, ThrowOnError>): RequestResult<AutomationsListApprovalsResponses, AutomationsListApprovalsErrors, ThrowOnError>;
    /**
     * Get an automation approval request
     *
     * Returns a single human-in-the-loop approval request. Needs automations:read.
     */
    getApproval<ThrowOnError extends boolean = false>(options: Options<AutomationsGetApprovalData, ThrowOnError>): RequestResult<AutomationsGetApprovalResponses, AutomationsGetApprovalErrors, ThrowOnError>;
    /**
     * Approve a pending automation request
     *
     * Approves a pending `approval.request` step and immediately resumes execution of the run's remaining steps. Needs automations:approve.
     */
    approveRequest<ThrowOnError extends boolean = false>(options: Options<AutomationsApproveRequestData, ThrowOnError>): RequestResult<AutomationsApproveRequestResponses, AutomationsApproveRequestErrors, ThrowOnError>;
    /**
     * Reject a pending automation request
     *
     * Rejects a pending `approval.request` step and marks the paused run as skipped (`approval_rejected`). Needs automations:approve.
     */
    rejectRequest<ThrowOnError extends boolean = false>(options: Options<AutomationsRejectRequestData, ThrowOnError>): RequestResult<AutomationsRejectRequestResponses, AutomationsRejectRequestErrors, ThrowOnError>;
}
export declare class Sequences extends HeyApiClient {
    /**
     * List drip sequences
     *
     * Returns timed contact drip sequences in the workspace, newest first. Also surfaced under `GET /api/v1/automations?kind=sequence`. Needs automations:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<SequencesListData, ThrowOnError>): RequestResult<SequencesListResponses, SequencesListErrors, ThrowOnError>;
    /**
     * Create a drip sequence
     *
     * Creates a timed contact drip sequence with `after` offsets (`0m`, `1d`, ...), stop conditions (`reply`), and optional WhatsApp approved templates. Always rejects `HUMAN_AGENT` tags. Needs automations:manage.
     */
    create<ThrowOnError extends boolean = false>(options: Options<SequencesCreateData, ThrowOnError>): RequestResult<SequencesCreateResponses, SequencesCreateErrors, ThrowOnError>;
    /**
     * Delete a drip sequence
     *
     * Deletes a drip sequence from the workspace. Needs automations:manage.
     */
    remove<ThrowOnError extends boolean = false>(options: Options<SequencesRemoveData, ThrowOnError>): RequestResult<SequencesRemoveResponses, SequencesRemoveErrors, ThrowOnError>;
    /**
     * Get a drip sequence
     *
     * Returns a single drip sequence's steps, stop conditions, status, and version. Needs automations:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<SequencesGetData, ThrowOnError>): RequestResult<SequencesGetResponses, SequencesGetErrors, ThrowOnError>;
    /**
     * Update a drip sequence
     *
     * Updates a drip sequence's timed steps and stop conditions. Supports optimistic concurrency via `If-Match`. Needs automations:manage.
     */
    update<ThrowOnError extends boolean = false>(options: Options<SequencesUpdateData, ThrowOnError>): RequestResult<SequencesUpdateResponses, SequencesUpdateErrors, ThrowOnError>;
    /**
     * Activate a drip sequence
     *
     * Activates a draft or paused drip sequence so contacts can be enrolled and timed steps execute. Needs automations:manage.
     */
    activate<ThrowOnError extends boolean = false>(options: Options<SequencesActivateData, ThrowOnError>): RequestResult<SequencesActivateResponses, SequencesActivateErrors, ThrowOnError>;
    /**
     * Pause a drip sequence
     *
     * Pauses an active drip sequence without deleting existing enrollments. Needs automations:manage.
     */
    pause<ThrowOnError extends boolean = false>(options: Options<SequencesPauseData, ThrowOnError>): RequestResult<SequencesPauseResponses, SequencesPauseErrors, ThrowOnError>;
    /**
     * Enroll a contact in a drip sequence
     *
     * Enrolls a contact into an active drip sequence (idempotent if already actively enrolled). Schedules step 0 according to its `after` offset. Needs automations:manage.
     */
    enroll<ThrowOnError extends boolean = false>(options: Options<SequencesEnrollData, ThrowOnError>): RequestResult<SequencesEnrollResponses, SequencesEnrollErrors, ThrowOnError>;
    /**
     * Unenroll a contact from a drip sequence
     *
     * Stops an active contact enrollment so no further timed steps are sent. Needs automations:manage.
     */
    unenroll<ThrowOnError extends boolean = false>(options: Options<SequencesUnenrollData, ThrowOnError>): RequestResult<SequencesUnenrollResponses, SequencesUnenrollErrors, ThrowOnError>;
    /**
     * List sequence enrollments
     *
     * Returns contacts enrolled in this drip sequence, filterable by enrollment status. Needs automations:read.
     */
    listEnrollments<ThrowOnError extends boolean = false>(options: Options<SequencesListEnrollmentsData, ThrowOnError>): RequestResult<SequencesListEnrollmentsResponses, SequencesListEnrollmentsErrors, ThrowOnError>;
}
export declare class Workflows extends HeyApiClient {
    /**
     * List chat workflows
     *
     * Returns chat workflow graphs in the workspace, newest first. Also surfaced under `GET /api/v1/automations?kind=workflow`. Needs automations:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<WorkflowsListData, ThrowOnError>): RequestResult<WorkflowsListResponses, WorkflowsListErrors, ThrowOnError>;
    /**
     * Create a chat workflow
     *
     * Creates a statically validated directed chat workflow graph (unique node/edge IDs, single trigger, full reachability, and platform-specific compliance guards). Needs automations:manage.
     */
    create<ThrowOnError extends boolean = false>(options: Options<WorkflowsCreateData, ThrowOnError>): RequestResult<WorkflowsCreateResponses, WorkflowsCreateErrors, ThrowOnError>;
    /**
     * Delete a chat workflow
     *
     * Deletes a chat workflow from the workspace. Needs automations:manage.
     */
    remove<ThrowOnError extends boolean = false>(options: Options<WorkflowsRemoveData, ThrowOnError>): RequestResult<WorkflowsRemoveResponses, WorkflowsRemoveErrors, ThrowOnError>;
    /**
     * Get a chat workflow
     *
     * Returns a single chat workflow's graph, trigger config, lifecycle status, and current version. Needs automations:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<WorkflowsGetData, ThrowOnError>): RequestResult<WorkflowsGetResponses, WorkflowsGetErrors, ThrowOnError>;
    /**
     * Update a chat workflow graph
     *
     * Updates a `draft` or `paused` chat workflow graph, snapshots a new immutable version, and supports `If-Match` concurrency. Returns `409 WorkflowActiveEditRefused` while active. Needs automations:manage.
     */
    update<ThrowOnError extends boolean = false>(options: Options<WorkflowsUpdateData, ThrowOnError>): RequestResult<WorkflowsUpdateResponses, WorkflowsUpdateErrors, ThrowOnError>;
    /**
     * Activate a chat workflow
     *
     * Activates a draft or paused chat workflow so matching triggers execute its graph. Needs automations:manage.
     */
    activate<ThrowOnError extends boolean = false>(options: Options<WorkflowsActivateData, ThrowOnError>): RequestResult<WorkflowsActivateResponses, WorkflowsActivateErrors, ThrowOnError>;
    /**
     * Pause a chat workflow
     *
     * Pauses an active chat workflow (required before editing its graph or restoring an earlier version). Needs automations:manage.
     */
    pause<ThrowOnError extends boolean = false>(options: Options<WorkflowsPauseData, ThrowOnError>): RequestResult<WorkflowsPauseResponses, WorkflowsPauseErrors, ThrowOnError>;
    /**
     * Duplicate a chat workflow
     *
     * Creates a new `draft` copy of an existing chat workflow graph with version 1. Needs automations:manage.
     */
    duplicate<ThrowOnError extends boolean = false>(options: Options<WorkflowsDuplicateData, ThrowOnError>): RequestResult<WorkflowsDuplicateResponses, WorkflowsDuplicateErrors, ThrowOnError>;
    /**
     * List workflow versions
     *
     * Returns all immutable version snapshots recorded for this chat workflow. Needs automations:read.
     */
    listVersions<ThrowOnError extends boolean = false>(options: Options<WorkflowsListVersionsData, ThrowOnError>): RequestResult<WorkflowsListVersionsResponses, WorkflowsListVersionsErrors, ThrowOnError>;
    /**
     * Get a specific workflow version
     *
     * Returns a single historical version snapshot of this chat workflow. Needs automations:read.
     */
    getVersion<ThrowOnError extends boolean = false>(options: Options<WorkflowsGetVersionData, ThrowOnError>): RequestResult<WorkflowsGetVersionResponses, WorkflowsGetVersionErrors, ThrowOnError>;
    /**
     * Restore a historical workflow version
     *
     * Restores a `draft` or `paused` chat workflow to an earlier version snapshot, creating a new latest version. Needs automations:manage.
     */
    restoreVersion<ThrowOnError extends boolean = false>(options: Options<WorkflowsRestoreVersionData, ThrowOnError>): RequestResult<WorkflowsRestoreVersionResponses, WorkflowsRestoreVersionErrors, ThrowOnError>;
    /**
     * List workflow executions
     *
     * Lists executions (live and test runs) of a chat workflow, newest first. Needs automations:read.
     */
    listExecutions<ThrowOnError extends boolean = false>(options: Options<WorkflowsListExecutionsData, ThrowOnError>): RequestResult<WorkflowsListExecutionsResponses, WorkflowsListExecutionsErrors, ThrowOnError>;
    /**
     * Run a manual test execution
     *
     * Dry-runs a chat workflow graph with supplied sample variables without sending external messages or mutating CRM records, recording a full node event timeline. Needs automations:manage.
     */
    runTest<ThrowOnError extends boolean = false>(options: Options<WorkflowsRunTestData, ThrowOnError>): RequestResult<WorkflowsRunTestResponses, WorkflowsRunTestErrors, ThrowOnError>;
    /**
     * Trigger a workflow via API
     *
     * Starts a live execution of a chat workflow (intended for `api_call` workflows), metering under `automationRuns` and emitting `workflow.run.*` webhooks. Needs automations:manage. The SDK does not send this request again by itself after a timeout or a `5xx`: the run may have started and sent messages or called webhooks before the failure, and sending it again could start a second run. Read what is there before you send it again.
     */
    trigger<ThrowOnError extends boolean = false>(options: Options<WorkflowsTriggerData, ThrowOnError>): RequestResult<WorkflowsTriggerResponses, WorkflowsTriggerErrors, ThrowOnError>;
    /**
     * Get workflow execution event timeline
     *
     * Returns the chronological node-by-node execution timeline for a workflow run. Needs automations:read.
     */
    listExecutionEvents<ThrowOnError extends boolean = false>(options: Options<WorkflowsListExecutionEventsData, ThrowOnError>): RequestResult<WorkflowsListExecutionEventsResponses, WorkflowsListExecutionEventsErrors, ThrowOnError>;
}
export declare class AdRules extends HeyApiClient {
    /**
     * List automated ad rules
     *
     * Lists scheduled automated ad rules in the workspace, newest first. Also surfaced under `GET /api/v1/automations?kind=ad_rule`. Needs automations:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<AdRulesListData, ThrowOnError>): RequestResult<AdRulesListResponses, AdRulesListErrors, ThrowOnError>;
    /**
     * Create an automated ad rule
     *
     * Creates a scheduled automated ad rule targeting campaigns, ad sets, or ads over a lookback window (`1d`–`30d`). Honors ad spend ceilings, kill switches, and `dailyRaiseLimit`. Needs automations:manage.
     */
    create<ThrowOnError extends boolean = false>(options: Options<AdRulesCreateData, ThrowOnError>): RequestResult<AdRulesCreateResponses, AdRulesCreateErrors, ThrowOnError>;
    /**
     * List automated ad rule activity
     *
     * Returns applied, blocked, failed, and undone actions taken by automated ad rules, including `previousState` snapshots for undo. Needs automations:read.
     */
    listActivity<ThrowOnError extends boolean = false>(options?: Options<AdRulesListActivityData, ThrowOnError>): RequestResult<AdRulesListActivityResponses, AdRulesListActivityErrors, ThrowOnError>;
    /**
     * Undo an automated ad rule action
     *
     * Reverts a prior automated `pause`, `resume`, or `rebudget` action back to its recorded `previousState`. Needs automations:manage.
     */
    undoActivity<ThrowOnError extends boolean = false>(options: Options<AdRulesUndoActivityData, ThrowOnError>): RequestResult<AdRulesUndoActivityResponses, AdRulesUndoActivityErrors, ThrowOnError>;
    /**
     * Delete an automated ad rule
     *
     * Deletes an automated ad rule from the workspace. Needs automations:manage.
     */
    remove<ThrowOnError extends boolean = false>(options: Options<AdRulesRemoveData, ThrowOnError>): RequestResult<AdRulesRemoveResponses, AdRulesRemoveErrors, ThrowOnError>;
    /**
     * Get an automated ad rule
     *
     * Returns a single automated ad rule's configuration and status. Needs automations:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<AdRulesGetData, ThrowOnError>): RequestResult<AdRulesGetResponses, AdRulesGetErrors, ThrowOnError>;
    /**
     * Update an automated ad rule
     *
     * Updates an automated ad rule with optional `If-Match` optimistic concurrency. Needs automations:manage.
     */
    update<ThrowOnError extends boolean = false>(options: Options<AdRulesUpdateData, ThrowOnError>): RequestResult<AdRulesUpdateResponses, AdRulesUpdateErrors, ThrowOnError>;
    /**
     * Activate an automated ad rule
     *
     * Activates a draft or paused automated ad rule. Needs automations:manage.
     */
    activate<ThrowOnError extends boolean = false>(options: Options<AdRulesActivateData, ThrowOnError>): RequestResult<AdRulesActivateResponses, AdRulesActivateErrors, ThrowOnError>;
    /**
     * Pause an automated ad rule
     *
     * Pauses an active automated ad rule. Needs automations:manage.
     */
    pause<ThrowOnError extends boolean = false>(options: Options<AdRulesPauseData, ThrowOnError>): RequestResult<AdRulesPauseResponses, AdRulesPauseErrors, ThrowOnError>;
}
export declare class AuditLogs extends HeyApiClient {
    /**
     * List the workspace's audit logs
     *
     * Lists the workspace's audit logs, newest first, 30 a page unless `limit` (at most 100) says otherwise: every command a member sent through the public API, the command line or MCP, who sent it, through which surface, the action, what it acted on and how it ended. Reads are not kept. `action` keeps one action (`shortLinks.chooseDefault`), `actor` what one member or one API key did. Pass the page's `nextCursor` as `cursor` for the next one. An audit log is kept 90 days. Needs audit-logs:read, which owners hold.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<AuditLogsListData, ThrowOnError>): RequestResult<AuditLogsListResponses, AuditLogsListErrors, ThrowOnError>;
}
export declare class Webhooks extends HeyApiClient {
    /**
     * List the event types
     *
     * Lists every event type an endpoint can subscribe to, each with when Peal sends it, in one page. New types are added over time; none is renamed or removed. Needs a credential of the workspace, and no permission.
     */
    eventTypes<ThrowOnError extends boolean = false>(options?: Options<WebhooksEventTypesData, ThrowOnError>): RequestResult<WebhooksEventTypesResponses, WebhooksEventTypesErrors, ThrowOnError>;
    /**
     * List the webhook endpoints
     *
     * Lists the workspace's webhook endpoints (10 at most), by id, 50 a page unless `limit` says otherwise. Never a secret or a header's value. Needs webhooks:read.
     */
    list<ThrowOnError extends boolean = false>(options?: Options<WebhooksListData, ThrowOnError>): RequestResult<WebhooksListResponses, WebhooksListErrors, ThrowOnError>;
    /**
     * Create a webhook endpoint
     *
     * Registers an endpoint that Peal sends the workspace's events of the types named, and answers it with its signing secret, shown this once. Peal checks that the address's host resolves to public addresses, now and before every delivery. A workspace has 10 endpoints at most. Under an `Idempotency-Key`, the endpoint's id is drawn from the key, which never expires for this route: sent again, the request makes nothing and is refused with `WebhookAlreadyCreated`, which names the endpoint, since its secret is never shown twice; once that endpoint is deleted, with `IdempotencyKeyReused`. Each delivery is a POST of a JSON body with three headers: `webhook-id` (the event's id), `webhook-timestamp` (the attempt's time, in seconds since the epoch) and `webhook-signature`, `v1,` and the base64 HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<raw body>`, keyed with the bytes the secret holds in base64 after `whsec_`; after a rotation, one such signature per secret still signing, separated by spaces. Needs webhooks:manage. Sent again under the same `Idempotency-Key`, it runs again rather than give back its first answer. Its answer holds the endpoint's signing secret, which Peal never keeps: sent again, the request is refused with `WebhookAlreadyCreated`.
     */
    create<ThrowOnError extends boolean = false>(options: Options<WebhooksCreateData, ThrowOnError>): RequestResult<WebhooksCreateResponses, WebhooksCreateErrors, ThrowOnError>;
    /**
     * Delete a webhook endpoint
     *
     * Deletes an endpoint and its signing secrets: nothing more is sent to it, and a delivery on its way is dropped. Its delivery log stays until it expires. Needs webhooks:manage.
     */
    delete<ThrowOnError extends boolean = false>(options: Options<WebhooksDeleteData, ThrowOnError>): RequestResult<WebhooksDeleteResponses, WebhooksDeleteErrors, ThrowOnError>;
    /**
     * Get a webhook endpoint
     *
     * Answers one endpoint: its address, event types, social accounts, header names and whether it is enabled. Never its secret or a header's value. Needs webhooks:read.
     */
    get<ThrowOnError extends boolean = false>(options: Options<WebhooksGetData, ThrowOnError>): RequestResult<WebhooksGetResponses, WebhooksGetErrors, ThrowOnError>;
    /**
     * Change a webhook endpoint
     *
     * Changes the fields sent; what is left out stays, so sending the same change again changes nothing more. A body with no field is refused (`InvalidRequest`). `enabled: true` turns a disabled endpoint back on. A new `url` on another origin, on an endpoint with headers, needs every header's value again, or `headers: []`. Needs webhooks:manage.
     */
    update<ThrowOnError extends boolean = false>(options: Options<WebhooksUpdateData, ThrowOnError>): RequestResult<WebhooksUpdateResponses, WebhooksUpdateErrors, ThrowOnError>;
    /**
     * Send a test event
     *
     * Sends one endpoint a test event, whatever it subscribes to or filters: `webhook.test`, or with the `type` query parameter a made-up event of that type marked `sample: true`. It is delivered and signed as any other, and shows in the delivery log. The endpoint must be enabled; the request has no body. 30 tests and resends an hour per workspace. Needs webhooks:manage.
     */
    test<ThrowOnError extends boolean = false>(options: Options<WebhooksTestData, ThrowOnError>): RequestResult<WebhooksTestResponses, WebhooksTestErrors, ThrowOnError>;
    /**
     * Rotate a webhook endpoint's secret
     *
     * Gives an endpoint a new signing secret, shown in this answer only. The previous one still signs beside it for 24 hours, and so does each one before it still inside its own 24 hours, up to 10 secrets: each delivery carries one signature per secret until then. Each call rotates again, `Idempotency-Key` or not. Each delivery is a POST of a JSON body with three headers: `webhook-id` (the event's id), `webhook-timestamp` (the attempt's time, in seconds since the epoch) and `webhook-signature`, `v1,` and the base64 HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<raw body>`, keyed with the bytes the secret holds in base64 after `whsec_`; after a rotation, one such signature per secret still signing, separated by spaces. Needs webhooks:manage. No answer is kept for an `Idempotency-Key` here. Each call draws a new signing secret.
     */
    rotateSecret<ThrowOnError extends boolean = false>(options: Options<WebhooksRotateSecretData, ThrowOnError>): RequestResult<WebhooksRotateSecretResponses, WebhooksRotateSecretErrors, ThrowOnError>;
}
export declare class Peal extends HeyApiClient {
    static readonly __registry: HeyApiRegistry<Peal>;
    constructor(args?: {
        client?: Client;
        key?: string;
    });
    private _workspace?;
    get workspace(): Workspace;
    private _partnerWorkspaces?;
    get partnerWorkspaces(): PartnerWorkspaces;
    private _socialAccounts?;
    get socialAccounts(): SocialAccounts;
    private _lookups?;
    get lookups(): Lookups;
    private _connect?;
    get connect(): Connect;
    private _oauthApps?;
    get oauthApps(): OauthApps;
    private _connectLinks?;
    get connectLinks(): ConnectLinks;
    private _media?;
    get media(): Media;
    private _posts?;
    get posts(): Posts;
    private _validate?;
    get validate(): Validate;
    private _approvals?;
    get approvals(): Approvals;
    private _pendingApprovals?;
    get pendingApprovals(): PendingApprovals;
    private _queues?;
    get queues(): Queues;
    private _recycling?;
    get recycling(): Recycling;
    private _feeds?;
    get feeds(): Feeds;
    private _tags?;
    get tags(): Tags;
    private _signatures?;
    get signatures(): Signatures;
    private _socialAccountSets?;
    get socialAccountSets(): SocialAccountSets;
    private _usage?;
    get usage(): Usage;
    private _links?;
    get links(): Links;
    private _analytics?;
    get analytics(): Analytics;
    private _inboxAnalytics?;
    get inboxAnalytics(): InboxAnalytics;
    private _ads?;
    get ads(): Ads;
    private _adsCreatives?;
    get adsCreatives(): AdsCreatives;
    private _adsTargeting?;
    get adsTargeting(): AdsTargeting;
    private _adsLeads?;
    get adsLeads(): AdsLeads;
    private _trackingTags?;
    get trackingTags(): TrackingTags;
    private _conversionEvents?;
    get conversionEvents(): ConversionEvents;
    private _comments?;
    get comments(): Comments;
    private _commentAutomations?;
    get commentAutomations(): CommentAutomations;
    private _inboxPosts?;
    get inboxPosts(): InboxPosts;
    private _adComments?;
    get adComments(): AdComments;
    private _messages?;
    get messages(): Messages;
    private _reviews?;
    get reviews(): Reviews;
    private _mentions?;
    get mentions(): Mentions;
    private _labels?;
    get labels(): Labels;
    private _contacts?;
    get contacts(): Contacts;
    private _customFields?;
    get customFields(): CustomFields;
    private _broadcasts?;
    get broadcasts(): Broadcasts;
    private _automations?;
    get automations(): Automations;
    private _sequences?;
    get sequences(): Sequences;
    private _workflows?;
    get workflows(): Workflows;
    private _adRules?;
    get adRules(): AdRules;
    private _auditLogs?;
    get auditLogs(): AuditLogs;
    private _webhooks?;
    get webhooks(): Webhooks;
}
export {};
