using NUnit.Framework;
using Peal;
using Peal.Partner_;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Partner.Account;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class CreateKeyTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "name": "x",
              "permissions": [
                "activity:read",
                "activity:read"
              ],
              "scopes": [
                "workspaces:read",
                "workspaces:read"
              ]
            }
            """;

        const string mockResponse = """
            {
              "key": "key",
              "partnerKey": {
                "createdAt": "2024-01-15T09:30:00.000Z",
                "createdBy": {
                  "id": "id",
                  "name": "name"
                },
                "expiresAt": "2024-01-15T09:30:00.000Z",
                "id": "id",
                "name": "name",
                "permissions": [
                  "activity:read",
                  "activity:read"
                ],
                "scopes": [
                  "workspaces:read",
                  "workspaces:read"
                ],
                "start": "start"
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/partner/account/keys")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPost()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Partner.Account.CreateKeyAsync(
            new NewPartnerKey
            {
                ExpiresInDays = null,
                Name = "x",
                Permissions = new List<Permission>()
                {
                    Permission.ActivityRead,
                    Permission.ActivityRead,
                },
                Scopes = new List<PartnerScope>()
                {
                    PartnerScope.WorkspacesRead,
                    PartnerScope.WorkspacesRead,
                },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "expiresInDays": 365,
              "name": "Production backend",
              "permissions": [
                "channel:read",
                "post:create",
                "post:schedule"
              ],
              "scopes": [
                "workspaces:read",
                "workspaces:write"
              ]
            }
            """;

        const string mockResponse = """
            {
              "key": "peal_partner_Vb2_synthetic_example_key",
              "partnerKey": {
                "createdAt": "2026-10-02T09:00:00.000Z",
                "createdBy": {
                  "id": "7c1e9a42-3b5d-4f86-a0c2-9d4e6b8f1a37",
                  "name": "Ada Moreau"
                },
                "id": "019a2b3d-6f7a-7b8c-9d0e-1f2a3b4c5d6e",
                "name": "Production backend",
                "permissions": [
                  "channel:read",
                  "post:create",
                  "post:schedule"
                ],
                "scopes": [
                  "workspaces:read",
                  "workspaces:write"
                ],
                "start": "peal_partner_Vb2"
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/partner/account/keys")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPost()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Partner.Account.CreateKeyAsync(
            new NewPartnerKey
            {
                ExpiresInDays = 365,
                Name = "Production backend",
                Permissions = new List<Permission>()
                {
                    Permission.ChannelRead,
                    Permission.PostCreate,
                    Permission.PostSchedule,
                },
                Scopes = new List<PartnerScope>()
                {
                    PartnerScope.WorkspacesRead,
                    PartnerScope.WorkspacesWrite,
                },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
