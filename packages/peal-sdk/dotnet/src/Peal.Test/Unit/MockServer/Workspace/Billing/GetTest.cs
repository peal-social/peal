using NUnit.Framework;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Workspace.Billing;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class GetTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string mockResponse = """
            {
              "account": {
                "billingWorkspaceId": "billingWorkspaceId",
                "billingWorkspaceName": "billingWorkspaceName",
                "id": "id",
                "otherWorkspaces": [
                  {
                    "name": "name",
                    "workspaceId": "workspaceId"
                  },
                  {
                    "name": "name",
                    "workspaceId": "workspaceId"
                  }
                ],
                "partner": true,
                "payer": true,
                "transfer": {
                  "expiresAt": "2024-01-15T09:30:00.000Z",
                  "offeredAt": "2024-01-15T09:30:00.000Z",
                  "offeredBy": "offeredBy",
                  "toUserId": "toUserId"
                },
                "workspaces": 1
              },
              "accounts": {
                "accountDays": 1000000,
                "connected": 1,
                "estimate": {
                  "amount": 1,
                  "currency": "currency"
                },
                "nextAccount": {
                  "amount": 1,
                  "currency": "currency"
                },
                "pooled": 1
              },
              "allowances": {
                "assistantRequests": 1000000,
                "channels": 1000000,
                "mediaStorage": 1000000,
                "members": 1000000,
                "scheduledPosts": 1000000
              },
              "currency": "currency",
              "enabled": true,
              "estimate": {
                "amount": 1,
                "currency": "currency"
              },
              "meters": [
                {
                  "allowance": 1,
                  "billable": 1,
                  "ceiling": {
                    "amount": 1,
                    "currency": "currency"
                  },
                  "estimate": {
                    "amount": 1,
                    "currency": "currency"
                  },
                  "group": "assistant",
                  "meter": "assistantRequests",
                  "most": 1,
                  "price": {
                    "cents": 1,
                    "per": 1
                  },
                  "priceConfirmed": true,
                  "resetsAt": "2024-01-15T09:30:00.000Z",
                  "used": 1
                },
                {
                  "allowance": 1,
                  "billable": 1,
                  "ceiling": {
                    "amount": 1,
                    "currency": "currency"
                  },
                  "estimate": {
                    "amount": 1,
                    "currency": "currency"
                  },
                  "group": "assistant",
                  "meter": "assistantRequests",
                  "most": 1,
                  "price": {
                    "cents": 1,
                    "per": 1
                  },
                  "priceConfirmed": true,
                  "resetsAt": "2024-01-15T09:30:00.000Z",
                  "used": 1
                }
              ],
              "paymentFailed": true,
              "paymentMethod": true,
              "plan": "free",
              "plans": [
                {
                  "allowances": {
                    "assistantRequests": 1000000,
                    "channels": 1000000,
                    "mediaStorage": 1000000,
                    "members": 1000000,
                    "scheduledPosts": 1000000
                  },
                  "plan": "free",
                  "price": {
                    "month": 1,
                    "year": 1
                  }
                },
                {
                  "allowances": {
                    "assistantRequests": 1000000,
                    "channels": 1000000,
                    "mediaStorage": 1000000,
                    "members": 1000000,
                    "scheduledPosts": 1000000
                  },
                  "plan": "free",
                  "price": {
                    "month": 1,
                    "year": 1
                  }
                }
              ],
              "rateCard": {
                "apiRequestsPerMinute": {
                  "onRequest": 1,
                  "withoutPaymentMethod": 1
                },
                "assistant": {
                  "margin": 1
                },
                "daysPerMonth": 1,
                "displayVatRate": 1,
                "meters": {
                  "assistantImages": {
                    "allowance": 1,
                    "allowanceWithout": 1,
                    "ceiling": 1
                  },
                  "assistantRequests": {
                    "allowance": 1,
                    "allowanceWithout": 1,
                    "ceiling": 1
                  },
                  "managedAds": {
                    "allowance": 1,
                    "allowanceWithout": 1,
                    "ceiling": 1
                  },
                  "outboundMessages": {
                    "allowance": 1,
                    "allowanceWithout": 1,
                    "ceiling": 1
                  },
                  "xApi": {
                    "allowance": 1,
                    "allowanceWithout": 1,
                    "ceiling": 1
                  }
                },
                "prices": {
                  "usd": {
                    "accounts": {
                      "bands": [
                        {
                          "monthly": 1,
                          "upTo": 1
                        },
                        {
                          "monthly": 1,
                          "upTo": 1
                        }
                      ]
                    },
                    "meters": {
                      "assistantImages": {
                        "cents": 1,
                        "per": 1
                      },
                      "assistantRequests": {
                        "cents": 1,
                        "per": 1
                      },
                      "managedAds": {
                        "cents": 1,
                        "per": 1
                      },
                      "outboundMessages": {
                        "cents": 1,
                        "per": 1
                      },
                      "xApi": {
                        "cents": 1,
                        "per": 1
                      }
                    }
                  }
                },
                "storage": {
                  "minimum": 1000000,
                  "perAccount": 1000000,
                  "withoutPaymentMethod": 1000000
                },
                "unverifiedCeiling": 1,
                "x": {
                  "defaultCeiling": 1,
                  "rates": {
                    "dmCreate": 1,
                    "dmEventRead": 1,
                    "ownedRead": 1,
                    "postCreate": 1,
                    "postCreateWithUrl": 1,
                    "postRead": 1,
                    "userRead": 1
                  },
                  "ratesReadOn": "2023-01-15"
                }
              },
              "subscription": {
                "cancelAtPeriodEnd": true,
                "currentPeriodEnd": "2024-01-15T09:30:00.000Z",
                "endsAt": "2024-01-15T09:30:00.000Z",
                "interval": "month",
                "plan": "starter",
                "startedAt": "2024-01-15T09:30:00.000Z",
                "status": "incomplete",
                "trialEnd": "2024-01-15T09:30:00.000Z"
              },
              "trial": {
                "available": true,
                "days": 1,
                "plan": "starter"
              },
              "upcomingInvoice": {
                "amount": 1,
                "currency": "currency"
              },
              "usage": {
                "assistantRequests": {
                  "resetsAt": "2024-01-15T09:30:00.000Z",
                  "used": 1
                },
                "channels": 1,
                "mediaStorage": 1000000,
                "members": 1,
                "scheduledPosts": {
                  "resetsAt": "2024-01-15T09:30:00.000Z",
                  "used": 1
                }
              },
              "vatRate": 1,
              "withdrawableUntil": "2024-01-15T09:30:00.000Z",
              "x": {
                "reads": true,
                "setAt": "2024-01-15T09:30:00.000Z"
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/billing")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Workspace.Billing.GetAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string mockResponse = """
            {
              "account": {
                "billingWorkspaceId": "4f6c2a1e-8b3d-4e7a-9c21-5d0f3b8a6e14",
                "billingWorkspaceName": "Harbour Coffee",
                "id": "019a3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d",
                "otherWorkspaces": [
                  {
                    "name": "name",
                    "workspaceId": "workspaceId"
                  }
                ],
                "partner": false,
                "payer": true,
                "workspaces": 1
              },
              "accounts": {
                "accountDays": 96,
                "connected": 4,
                "estimate": {
                  "amount": 600,
                  "currency": "usd"
                },
                "nextAccount": {
                  "amount": 500,
                  "currency": "usd"
                },
                "pooled": 4
              },
              "allowances": {
                "mediaStorage": 20000000000
              },
              "currency": "usd",
              "enabled": true,
              "estimate": {
                "amount": 600,
                "currency": "usd"
              },
              "meters": [
                {
                  "allowance": 10000,
                  "billable": 0,
                  "estimate": {
                    "amount": 0,
                    "currency": "usd"
                  },
                  "meter": "outboundMessages",
                  "price": {
                    "cents": 100,
                    "per": 10000
                  },
                  "priceConfirmed": true,
                  "resetsAt": "2026-12-01T00:00:00.000Z",
                  "used": 284
                }
              ],
              "paymentFailed": false,
              "paymentMethod": true,
              "plan": "payAsYouGo",
              "plans": [
                {
                  "allowances": {
                    "channels": 2,
                    "mediaStorage": 1000000000
                  },
                  "plan": "free"
                },
                {
                  "allowances": {
                    "mediaStorage": 20000000000
                  },
                  "plan": "payAsYouGo"
                }
              ],
              "rateCard": {
                "apiRequestsPerMinute": {
                  "onRequest": 1200,
                  "withoutPaymentMethod": 60
                },
                "assistant": {
                  "margin": 30
                },
                "daysPerMonth": 30,
                "displayVatRate": 20,
                "meters": {
                  "assistantImages": {
                    "allowance": 10,
                    "allowanceWithout": 0,
                    "ceiling": 0
                  },
                  "assistantRequests": {
                    "allowance": 100,
                    "allowanceWithout": 0,
                    "ceiling": 0
                  },
                  "managedAds": {
                    "allowance": 500,
                    "allowanceWithout": 500
                  },
                  "outboundMessages": {
                    "allowance": 10000,
                    "allowanceWithout": 10000
                  },
                  "xApi": {
                    "allowance": 0,
                    "allowanceWithout": 0,
                    "ceiling": 2500
                  }
                },
                "prices": {
                  "usd": {
                    "accounts": {
                      "bands": [
                        {
                          "monthly": 0,
                          "upTo": 2
                        },
                        {
                          "monthly": 500,
                          "upTo": 10
                        },
                        {
                          "monthly": 300,
                          "upTo": 100
                        },
                        {
                          "monthly": 100
                        }
                      ]
                    },
                    "meters": {
                      "assistantImages": {
                        "cents": 5,
                        "per": 1
                      },
                      "assistantRequests": {
                        "cents": 1,
                        "per": 1
                      },
                      "managedAds": {
                        "cents": 1,
                        "per": 1
                      },
                      "outboundMessages": {
                        "cents": 100,
                        "per": 10000
                      },
                      "xApi": {
                        "cents": 1,
                        "per": 10
                      }
                    }
                  }
                },
                "storage": {
                  "minimum": 5000000000,
                  "perAccount": 5000000000,
                  "withoutPaymentMethod": 1000000000
                },
                "unverifiedCeiling": 100,
                "x": {
                  "defaultCeiling": 2500,
                  "rates": {
                    "dmCreate": 15,
                    "dmEventRead": 10,
                    "ownedRead": 1,
                    "postCreate": 15,
                    "postCreateWithUrl": 200,
                    "postRead": 5,
                    "userRead": 10
                  },
                  "ratesReadOn": "2026-11-14"
                }
              },
              "subscription": {
                "cancelAtPeriodEnd": false,
                "currentPeriodEnd": "2026-12-01T00:00:00.000Z",
                "interval": "month",
                "plan": "payAsYouGo",
                "startedAt": "2026-10-01T00:00:00.000Z",
                "status": "active"
              },
              "usage": {
                "assistantRequests": {
                  "resetsAt": "2026-11-25T00:00:00.000Z",
                  "used": 6
                },
                "channels": 4,
                "mediaStorage": 734003200,
                "members": 3,
                "scheduledPosts": {
                  "resetsAt": "2026-12-01T00:00:00.000Z",
                  "used": 41
                }
              },
              "vatRate": 20,
              "x": {
                "reads": false
              }
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/workspace/billing")
                    .UsingGet()
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Workspace.Billing.GetAsync();
        JsonAssert.AreEqual(response, mockResponse);
    }
}
